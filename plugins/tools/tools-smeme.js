import { AttachmentBuilder } from "discord.js";
import path from "node:path";
import config from "../../config.js";
import {
  downloadMessageAttachment,
  getMessageAttachment,
} from "../../services/discord-attachments.js";
import { postMediaForm } from "../../services/api-media.js";
import {
  getVideoDuration,
  MAX_STICKER_VIDEO_SECONDS,
} from "../../services/sticker-converter.js";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

function getMediaKind(attachment) {
  const contentType = attachment.contentType?.split(";")[0].toLowerCase();
  if (contentType?.startsWith("image/")) return "image";
  if (contentType?.startsWith("video/")) return "video";

  const extension = path
    .extname(attachment.name || new URL(attachment.url).pathname)
    .toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".webp"].includes(extension)) return "image";
  if ([".mp4", ".mov", ".m4v", ".webm"].includes(extension)) return "video";
  return null;
}

function getOutputExtension(contentType, fallback) {
  if (!contentType) return fallback;
  if (contentType.includes("png")) return "png";
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  if (contentType.includes("mp4")) return "mp4";
  if (contentType.includes("webm")) return "webm";
  return fallback;
}

async function removeProcessingMessage(message) {
  if (!message.deletable) return;
  try {
    await message.delete();
  } catch (error) {
    if (error.code !== 10008) {
      console.error("[SMEME] Failed to remove processing message:", error);
    }
  }
}

export default {
  prefix: "smeme",
  category: "maker",
  aliases: ["stickermeme"],

  async execute(message, args) {
    const text = args.join(" ").trim();
    const parts = text.split("|").map((part) => part.trim());
    const examples =
      `\`${config.prefix}smeme teks atas|teks tengah|teks bawah\`\n` +
      `Kosongkan bagian yang tidak dipakai, misalnya \`${config.prefix}smeme ||teks bawah\`.`;

    if (!text || parts.length > 3 || !parts.some(Boolean)) {
      return message.reply(
        `Balas atau lampirkan gambar/video dan sertakan teks meme.\n${examples}`,
      );
    }

    const attachment = await getMessageAttachment(message);
    if (!attachment) {
      return message.reply(
        `Balas atau lampirkan gambar/video (maks. ${MAX_STICKER_VIDEO_SECONDS} detik untuk video).\n${examples}`,
      );
    }

    const kind = getMediaKind(attachment);
    if (!kind) {
      return message.reply("Media harus berupa gambar atau video.");
    }

    const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    if (attachment.size > maxBytes) {
      return message.reply(
        `Ukuran ${kind === "video" ? "video" : "gambar"} melebihi batas ${Math.floor(maxBytes / 1024 / 1024)} MB.`,
      );
    }

    const processingMessage = await message.reply(
      kind === "video"
        ? "⏳ Membuat video meme..."
        : "⏳ Membuat gambar meme...",
    );

    try {
      const media = await downloadMessageAttachment(attachment, maxBytes);
      if (
        (kind === "image" && !media.contentType.startsWith("image/")) ||
        (kind === "video" && !media.contentType.startsWith("video/"))
      ) {
        await processingMessage.edit(
          "Format file tidak sesuai. Lampirkan gambar atau video yang valid.",
        );
        return;
      }

      if (kind === "video") {
        const duration = await getVideoDuration(media.buffer, media.extension);
        if (duration > MAX_STICKER_VIDEO_SECONDS) {
          await processingMessage.edit(
            `Durasi video ${duration.toFixed(1)} detik. Batas maksimal ${MAX_STICKER_VIDEO_SECONDS} detik.`,
          );
          return;
        }
      }

      const params = {};
      if (parts.length > 0) params.top = parts[0];
      if (parts.length > 1) params.middle = parts[1];
      if (parts.length > 2) params.bottom = parts[2];

      const result = await postMediaForm(
        kind === "video" ? "maker/smeme-video" : "maker/smeme",
        {
          fieldName: kind,
          filename: `smeme-input.${media.extension}`,
          contentType: media.contentType,
          buffer: media.buffer,
          params,
          timeout: 90_000,
        },
      );

      const outputExt = getOutputExtension(
        result.contentType,
        kind === "video" ? "mp4" : "png",
      );

      await processingMessage.edit({
        content:
          kind === "video"
            ? "✅ Video meme siap."
            : "✅ Gambar meme siap.",
        files: [
          new AttachmentBuilder(result.buffer, {
            name: `smeme.${outputExt}`,
          }),
        ],
      });
    } catch (error) {
      await removeProcessingMessage(processingMessage);
      throw error;
    }
  },
};