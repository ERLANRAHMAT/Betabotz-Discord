import { AttachmentBuilder } from "discord.js";
import { fromBuffer } from "file-type";
import config from "../../config.js";
import {
  downloadMessageAttachment,
  getMessageAttachment,
} from "../../services/discord-attachments.js";
import {
  postJsonMedia,
  uploadApiImage,
} from "../../services/api-media.js";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TIME_PATTERN = /^\d{1,2}:\d{2}(?::\d{2})?$/;

async function removeProcessingMessage(message) {
  if (!message.deletable) return;
  try {
    await message.delete();
  } catch (error) {
    if (error.code !== 10008) {
      console.error("[SPOTIFY PLAYER] Failed to remove processing message:", error);
    }
  }
}

export default {
  prefix: "spotifyplayer",
  category: "maker",
  aliases: ["spotifymaker"],
  async execute(message, args) {
    const command = message.content
      .slice(config.prefix.length)
      .trim()
      .split(/\s+/, 1)[0];
    const parts = args.join(" ").split("|").map((part) => part.trim());
    const [top, title, artist, duration, currentTime, ...extra] = parts;

    if (
      !top ||
      !title ||
      !artist ||
      !duration ||
      !currentTime ||
      extra.length ||
      !TIME_PATTERN.test(duration) ||
      !TIME_PATTERN.test(currentTime)
    ) {
      return message.reply(
        `Format: \`${config.prefix}${command} top|judul|artis|durasi|waktu sekarang\`\nContoh: \`${config.prefix}${command} top|C.H.R.I.S.Y.E|Diskoria|3:45|1:20\`\nReply atau lampirkan gambar cover.`,
      );
    }

    const attachment = await getMessageAttachment(message);
    if (!attachment) {
      return message.reply("Reply atau lampirkan gambar untuk cover Spotify Player.");
    }

    const media = await downloadMessageAttachment(attachment, MAX_IMAGE_BYTES);
    if (!/^image\/(jpeg|png|webp)$/i.test(media.contentType)) {
      return message.reply("Cover harus berupa gambar JPEG, PNG, atau WebP (maksimal 5 MB).");
    }

    const processingMessage = await message.reply("⏳ Membuat Spotify Player...");
    try {
      const imageUrl = await uploadApiImage(
        media.buffer,
        media.contentType,
        `spotify-cover.${media.extension}`,
      );
      const result = await postJsonMedia(
        "maker/spotify-player",
        { img: imageUrl },
        { top, judul: title, artis: artist, durasi: duration, WaktuSekarang: currentTime },
      );
      const type = await fromBuffer(result.buffer);
      if (!type?.mime.startsWith("image/")) {
        throw new Error("Spotify Player API did not return a valid image.");
      }

      await processingMessage.edit({
        content: `✅ Spotify Player: ${title} — ${artist}`,
        files: [
          new AttachmentBuilder(result.buffer, {
            name: `spotify-player.${type.ext}`,
          }),
        ],
      });
    } catch (error) {
      await removeProcessingMessage(processingMessage);
      throw error;
    }
  },
};
