import axios from "axios";
import { fromBuffer } from "file-type";

export async function getMessageAttachment(message) {
  const attachment = message.attachments?.first();
  if (attachment) return attachment;

  const referencedMessageId = message.reference?.messageId;
  if (!referencedMessageId) return null;

  const referencedMessage = await message.channel.messages.fetch(
    referencedMessageId,
  );
  return referencedMessage.attachments?.first() ?? null;
}

export async function downloadMessageAttachment(attachment, maxBytes) {
  if (!attachment?.url) {
    throw new TypeError("A Discord attachment with a URL is required.");
  }
  if (attachment.size > maxBytes) {
    throw new RangeError(
      `Attachment exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB limit.`,
    );
  }

  const response = await axios.get(attachment.url, {
    responseType: "arraybuffer",
    timeout: 60_000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
  });
  const buffer = Buffer.from(response.data);
  if (!buffer.length) throw new Error("Discord returned an empty attachment.");
  if (buffer.length > maxBytes) {
    throw new RangeError(
      `Attachment exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB limit.`,
    );
  }

  const detectedType = await fromBuffer(buffer);
  const contentType =
    detectedType?.mime ||
    response.headers["content-type"]?.split(";")[0] ||
    attachment.contentType?.split(";")[0] ||
    "application/octet-stream";

  return {
    buffer,
    contentType: contentType.toLowerCase(),
    extension: detectedType?.ext || "bin",
  };
}
