import { AttachmentBuilder } from "discord.js";
import axios from "axios";
import { fromBuffer } from "file-type";
import config from "../../config.js";
import uploadImage from "../../lib/uploadImage.js";
import {
  downloadMessageAttachment,
  getMessageAttachment,
} from "../../services/discord-attachments.js";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function getApiUrl(endpoint, params = {}) {
  const url = new URL(`https://api.betabotz.eu.org/api/maker/${endpoint}`);
  url.searchParams.set("apikey", config.apikey_lann);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }
  return url;
}

async function removeProcessingMessage(message) {
  if (!message.deletable) return;
  try {
    await message.delete();
  } catch (error) {
    if (error.code !== 10008) {
      console.error("[MAKER] Failed to remove processing message:", error);
    }
  }
}

async function sendGeneratedImage(message, { filename, progress, makeUrl }) {
  const processingMessage = await message.reply(progress);
  try {
    const response = await axios.get(await makeUrl(), {
      responseType: "arraybuffer",
      timeout: 90_000,
      maxContentLength: 25 * 1024 * 1024,
    });
    const buffer = Buffer.from(response.data);
    const type = await fromBuffer(buffer);
    if (!type?.mime.startsWith("image/")) {
      throw new Error("The maker API did not return a valid image.");
    }

    await processingMessage.edit({
      content: "✅ Gambar berhasil dibuat.",
      files: [
        new AttachmentBuilder(buffer, {
          name: `${filename}.${type.ext}`,
        }),
      ],
    });
  } catch (error) {
    await removeProcessingMessage(processingMessage);
    throw error;
  }
}

async function getImageInput(message, command) {
  const attachment = await getMessageAttachment(message);
  if (!attachment) {
    await message.reply(
      `Lampirkan atau reply gambar, lalu gunakan \`${config.prefix}${command} ...\`.`,
    );
    return null;
  }

  const media = await downloadMessageAttachment(attachment, MAX_IMAGE_BYTES);
  if (!/^image\/(jpeg|png|webp)$/i.test(media.contentType)) {
    await message.reply("Format gambar yang didukung: JPEG, PNG, atau WebP.");
    return null;
  }
  return media.buffer;
}

async function fakeCall(message, args, command, android) {
  const [name, duration, ...extra] = args.join(" ").split("|").map((part) => part.trim());
  const example = `\`${config.prefix}${command} Budi Santoso|00:42\``;
  if (!name || !duration || extra.length || !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(duration)) {
    return message.reply(
      `Format: \`${config.prefix}${command} nama|durasi\`\nDurasi gunakan MM:SS atau HH:MM:SS. Contoh: ${example}\nReply atau lampirkan gambar.`,
    );
  }

  const image = await getImageInput(message, command);
  if (!image) return;

  return sendGeneratedImage(message, {
    filename: android ? "fakecall-android" : "fakecall-ios",
    progress: "⏳ Membuat Fake Call...",
    makeUrl: async () => {
      const imageUrl = await uploadImage(image);
      if (!imageUrl) throw new Error("Gagal mengunggah gambar sumber.");
      return getApiUrl(
        android ? "canvas-fakeCallAndro" : "canvas-fakeCallIos",
        { nama: name, durasi: duration, url: imageUrl },
      );
    },
  });
}

async function fakeDana(message, args, command) {
  const amount = args.join(" ").trim();
  if (!/^\d+$/.test(amount)) {
    return message.reply(
      `Format: \`${config.prefix}${command} <nominal>\`\nContoh: \`${config.prefix}${command} 5000000\``,
    );
  }
  return sendGeneratedImage(message, {
    filename: "fake-dana",
    progress: "⏳ Membuat gambar saldo DANA...",
    makeUrl: async () => getApiUrl("canvas-fakeSaldoDana", { saldo: amount }),
  });
}

async function fakeFreeFire(message, args, command) {
  const [username, lobby, ...extra] = args.join(" ").split("|").map((part) => part.trim());
  if (!username || !/^\d+$/.test(lobby || "") || extra.length) {
    return message.reply(
      `Format: \`${config.prefix}${command} username|lobby\`\nLobby harus angka 1–45. Contoh: \`${config.prefix}${command} ProPlayer123|6\``,
    );
  }
  const lobbyNumber = Number(lobby);
  if (lobbyNumber < 1 || lobbyNumber > 45) {
    return message.reply("Lobby harus berupa angka dari 1 sampai 45.");
  }

  return sendGeneratedImage(message, {
    filename: "fake-free-fire",
    progress: "⏳ Membuat gambar Free Fire...",
    makeUrl: async () =>
      getApiUrl("canvas-fakeFf", { username, lobby: lobbyNumber }),
  });
}

async function fakeMobileLegends(message, args, command) {
  const [username, rank, border, ...extra] = args.join(" ").split("|").map((part) => part.trim());
  const validRanks = ["gm", "epic", "legend", "mawi", "honor", "glory", "imo"];
  if (!username || !rank || !/^\d+$/.test(border || "") || extra.length) {
    return message.reply(
      `Format: \`${config.prefix}${command} username|rank|border\`\nRank: ${validRanks.join(", ")}\nBorder: 1–16. Contoh: \`${config.prefix}${command} MitoExe|gm|1\``,
    );
  }
  if (!validRanks.includes(rank.toLowerCase())) {
    return message.reply(`Rank tidak valid. Pilih: ${validRanks.join(", ")}.`);
  }
  const borderNumber = Number(border);
  if (borderNumber < 1 || borderNumber > 16) {
    return message.reply("Border harus berupa angka dari 1 sampai 16.");
  }

  const image = await getImageInput(message, command);
  if (!image) return;
  return sendGeneratedImage(message, {
    filename: "fake-mobile-legends",
    progress: "⏳ Membuat gambar Mobile Legends...",
    makeUrl: async () => {
      const avatar = await uploadImage(image);
      if (!avatar) throw new Error("Gagal mengunggah gambar sumber.");
      return getApiUrl("canvas-fakeMl", {
        username,
        rank: rank.toLowerCase(),
        border: borderNumber,
        avatar,
      });
    },
  });
}

async function fakeTelegram(message, args, command) {
  const [bio, name, phone, username, ...extra] = args.join(" ").split("|").map((part) => part.trim());
  if (!bio || !name || !phone || !username || extra.length) {
    return message.reply(
      `Format: \`${config.prefix}${command} bio|nama|ponsel|username\`\nContoh: \`${config.prefix}${command} Just a dev|Budi Santoso|+6281234567890|budisantoso\`\nReply atau lampirkan gambar profil.`,
    );
  }

  const image = await getImageInput(message, command);
  if (!image) return;
  return sendGeneratedImage(message, {
    filename: "fake-telegram",
    progress: "⏳ Membuat gambar profil Telegram...",
    makeUrl: async () => {
      const avatar = await uploadImage(image);
      if (!avatar) throw new Error("Gagal mengunggah gambar sumber.");
      return getApiUrl("canvas-fakeTele", {
        bio,
        nama: name,
        ponsel: phone,
        username,
        url: avatar,
      });
    },
  });
}

async function fakeOvo(message, args, command) {
  const amount = args.join(" ").trim();
  if (!/^\d+$/.test(amount)) {
    return message.reply(
      `Format: \`${config.prefix}${command} <nominal>\`\nContoh: \`${config.prefix}${command} 1000000\``,
    );
  }
  return sendGeneratedImage(message, {
    filename: "fake-ovo",
    progress: "⏳ Membuat gambar saldo OVO...",
    makeUrl: async () => getApiUrl("canvas-fakeOvo", { amount }),
  });
}

export default {
  prefix: "fakecall",
  category: "maker",
  aliases: [
    "fakecallios",
    "fakecallandro",
    "fakedana",
    "fakeff",
    "fakeml",
    "fakeovo",
    "faketele",
  ],
  async execute(message, args) {
    const command =
      message.content
        .slice(config.prefix.length)
        .trim()
        .split(/\s+/, 1)[0]
        ?.toLowerCase() || "fakecall";

    switch (command) {
      case "fakecallandro":
        return fakeCall(message, args, command, true);
      case "fakecall":
      case "fakecallios":
        return fakeCall(message, args, command, false);
      case "fakedana":
        return fakeDana(message, args, command);
      case "fakeff":
        return fakeFreeFire(message, args, command);
      case "fakeml":
        return fakeMobileLegends(message, args, command);
      case "fakeovo":
        return fakeOvo(message, args, command);
      case "faketele":
        return fakeTelegram(message, args, command);
      default:
        return message.reply("Command maker tidak dikenali.");
    }
  },
};
