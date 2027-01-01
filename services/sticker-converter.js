import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FFMPEG_PATH = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE_PATH = process.env.FFPROBE_PATH || "ffprobe";
const CWEBP_PATH = process.env.CWEBP_PATH || "cwebp";
const IMG2WEBP_PATH = process.env.IMG2WEBP_PATH || "img2webp";
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const MAX_STICKER_VIDEO_SECONDS = 20;
const PROFILES = [
  { size: 512, fps: 10, quality: 50 },
  { size: 384, fps: 8, quality: 38 },
  { size: 300, fps: 7, quality: 28 },
];

function runCommand(command, args, cwd, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    let stderr = "";
    let stdout = "";
    let settled = false;
    let timedOut = false;
    let timeout;
    const process = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const settle = (error, output) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(output);
    };

    timeout = setTimeout(() => {
      timedOut = true;
      process.kill("SIGKILL");
    }, timeoutMs);

    process.stderr?.on("data", (chunk) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    process.stdout?.on("data", (chunk) => {
      stdout = `${stdout}${chunk.toString()}`.slice(-2000);
    });
    process.once("error", (error) => settle(error));
    process.once("close", (code) => {
      if (timedOut) {
        return settle(new Error(`${path.basename(command)} exceeded its ${timeoutMs} ms timeout.`));
      }
      if (code !== 0) {
        const details = stderr.trim().slice(-500);
        return settle(
          new Error(
            `${path.basename(command)} exited with code ${code}${details ? `: ${details}` : ""}`,
          ),
        );
      }
      settle(null, stdout.trim());
    });
  });
}

async function withScratchDirectory(callback) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "betabotz-sticker-"),
  );
  try {
    return await callback(directory);
  } finally {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      console.error("[STICKER] Failed to remove temporary files:", error);
    }
  }
}

export async function getVideoDuration(source, extension = "mp4") {
  return withScratchDirectory(async (directory) => {
    const safeExtension = extension.replace(/[^a-z0-9]/gi, "") || "mp4";
    const input = path.join(directory, `video.${safeExtension}`);
    fs.writeFileSync(input, source);

    const output = await runCommand(
      FFPROBE_PATH,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        input,
      ],
      directory,
      30_000,
    );
    const duration = Number(output);
    if (!Number.isFinite(duration) || duration < 0) {
      throw new Error("FFprobe could not determine the video duration.");
    }
    return duration;
  });
}

function isWebp(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length > 29 &&
    buffer.toString("latin1", 0, 4) === "RIFF" &&
    buffer.toString("latin1", 8, 12) === "WEBP"
  );
}

function paddingFilter(size) {
  return `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba`;
}

function validateOutput(buffer) {
  if (!isWebp(buffer)) {
    throw new Error("The sticker converter did not produce a valid WebP file.");
  }
  if (buffer.length > MAX_OUTPUT_BYTES) {
    throw new Error("The converted sticker exceeds Discord's 8 MB safe limit.");
  }
  return buffer;
}

async function convertStatic(source, profile) {
  return withScratchDirectory(async (directory) => {
    const input = path.join(directory, `${randomUUID()}.src`);
    const frame = path.join(directory, "frame.png");
    const output = path.join(directory, "sticker.webp");
    fs.writeFileSync(input, source);

    await runCommand(
      FFMPEG_PATH,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-threads",
        "1",
        "-i",
        input,
        "-frames:v",
        "1",
        "-vf",
        paddingFilter(profile.size),
        frame,
      ],
      directory,
    );
    await runCommand(
      CWEBP_PATH,
      ["-q", String(profile.quality), "-m", "6", frame, "-o", output],
      directory,
    );
    return validateOutput(fs.readFileSync(output));
  });
}

async function convertAnimation(source, profile) {
  return withScratchDirectory(async (directory) => {
    const input = path.join(directory, `${randomUUID()}.src`);
    const framePattern = path.join(directory, "frame-%03d.png");
    const output = path.join(directory, "sticker.webp");
    fs.writeFileSync(input, source);

    await runCommand(
      FFMPEG_PATH,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-threads",
        "1",
        "-i",
        input,
        "-t",
        String(MAX_STICKER_VIDEO_SECONDS),
        "-an",
        "-vf",
        `fps=${profile.fps},${paddingFilter(profile.size)}`,
        "-frames:v",
        String(MAX_STICKER_VIDEO_SECONDS * profile.fps),
        "-start_number",
        "0",
        framePattern,
      ],
      directory,
    );

    const frames = fs
      .readdirSync(directory)
      .filter((name) => /^frame-\d+\.png$/.test(name))
      .sort()
      .map((name) => path.join(directory, name));
    if (frames.length === 0) {
      throw new Error("FFmpeg did not extract any video frames.");
    }

    await runCommand(
      IMG2WEBP_PATH,
      [
        "-loop",
        "0",
        "-lossy",
        "-q",
        String(profile.quality),
        "-m",
        "6",
        "-d",
        String(Math.round(1000 / profile.fps)),
        ...frames,
        "-o",
        output,
      ],
      directory,
    );
    return validateOutput(fs.readFileSync(output));
  });
}

async function tryProfiles(convert) {
  let lastError;
  for (const profile of PROFILES) {
    try {
      return await convert(profile);
    } catch (error) {
      if (!error.message.includes("exceeds Discord")) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

export async function createImageSticker(source) {
  return tryProfiles((profile) => convertStatic(source, profile));
}

export async function createAnimatedSticker(source) {
  return tryProfiles((profile) => convertAnimation(source, profile));
}
