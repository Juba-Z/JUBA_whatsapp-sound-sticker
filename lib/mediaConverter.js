import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import WebP from 'node-webpmux';

const execFileAsync = promisify(execFile);
const ffprobePath = ffprobeStatic.path;

const TARGET_SIZE_BYTES = 500 * 1024;
const MAX_SIZE_BYTES = 900 * 1024;

const COMPRESSION_LADDER = [
  { fps: 15, quality: 70 },
  { fps: 12, quality: 55 },
  { fps: 10, quality: 45 },
  { fps: 8, quality: 35 },
  { fps: 6, quality: 25 },
  { fps: 5, quality: 18 }
];

function buildWhatsAppExif({
  packId = 'com.soundsticker.whatsapp.bot',
  packName = 'ملصقات صوتية',
  publisher = 'Sound Sticker Bot',
  emojis = ['🔊']
} = {}) {
  const json = JSON.stringify({
    'sticker-pack-id': packId,
    'sticker-pack-name': packName,
    'sticker-pack-publisher': publisher,
    emojis
  });
  const jsonBuf = Buffer.from(json, 'utf8');

  const exifHeader = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);

  exifHeader.writeUInt32LE(jsonBuf.length, 14);
  return Buffer.concat([exifHeader, jsonBuf]);
}

async function attachStickerExif(webpBuffer) {
  const img = new WebP.Image();
  await img.load(webpBuffer);
  img.exif = buildWhatsAppExif();
  return img.save(null);
}

export async function probeMedia(inputPath) {
  if (!ffprobePath) {
    throw new Error('ffprobe-static binary path is unavailable.');
  }

  const { stdout } = await execFileAsync(
    ffprobePath,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const info = JSON.parse(stdout || '{}');
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const formatDuration = Number(info.format?.duration);
  const streamDuration = Number(videoStream?.duration || audioStream?.duration);
  const durationSec = Number.isFinite(formatDuration) && formatDuration > 0
    ? formatDuration
    : Number.isFinite(streamDuration) && streamDuration > 0
      ? streamDuration
      : null;

  return {
    durationSec,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    width: Number(videoStream?.width) || null,
    height: Number(videoStream?.height) || null
  };
}

function clampTrimParams(rawStart, rawDuration, mediaDurationSec) {
  let startTime = Number.isFinite(rawStart) && rawStart >= 0 ? rawStart : 0;
  let duration = Number.isFinite(rawDuration) ? Math.min(10, Math.max(1, rawDuration)) : 3;

  if (Number.isFinite(mediaDurationSec) && mediaDurationSec > 0) {
    if (startTime >= mediaDurationSec) {
      startTime = Math.max(0, mediaDurationSec - Math.min(duration, mediaDurationSec));
    }
    const remaining = Math.max(0.2, mediaDurationSec - startTime);
    duration = Math.min(duration, remaining);
  }

  return {
    startTime: Number(startTime.toFixed(2)),
    duration: Number(duration.toFixed(2))
  };
}

async function renderAnimatedWebPFromVideo({ inputPath, outputPath, startTime, duration, fps, quality }) {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path is unavailable.');
  }

  const vf = [
    `fps=${fps}`,
    'scale=512:512:force_original_aspect_ratio=decrease',
    'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
    'setsar=1',
    'format=yuva420p'
  ].join(',');

  const args = [
    '-y',
    '-ss', String(startTime),
    '-t', String(duration),
    '-i', inputPath,
    '-vf', vf,
    '-vcodec', 'libwebp',
    '-lossless', '0',
    '-compression_level', '6',
    '-q:v', String(quality),
    '-loop', '0',
    '-preset', 'default',
    '-an',
    '-vsync', '0',
    outputPath
  ];

  await execFileAsync(ffmpegPath, args, { maxBuffer: 20 * 1024 * 1024 });
}

async function renderAnimatedWebPFromImage({ imagePath, outputPath, duration = 2, fps = 10, quality = 65 }) {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path is unavailable.');
  }

  const vf = [
    `fps=${fps}`,
    'scale=512:512:force_original_aspect_ratio=decrease',
    'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
    'setsar=1',
    'format=yuva420p'
  ].join(',');

  const args = [
    '-y',
    '-loop', '1',
    '-t', String(duration),
    '-i', imagePath,
    '-vf', vf,
    '-vcodec', 'libwebp',
    '-lossless', '0',
    '-compression_level', '6',
    '-q:v', String(quality),
    '-loop', '0',
    '-preset', 'default',
    '-an',
    '-vsync', '0',
    outputPath
  ];

  await execFileAsync(ffmpegPath, args, { maxBuffer: 20 * 1024 * 1024 });
}

async function extractOpusAudio({ inputPath, outputPath, startTime = 0, duration = 6 }) {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path is unavailable.');
  }

  const args = [
    '-y',
    '-ss', String(startTime),
    '-t', String(duration),
    '-i', inputPath,
    '-vn',
    '-c:a', 'libopus',
    '-b:a', '64k',
    '-ac', '1',
    '-f', 'ogg',
    outputPath
  ];

  await execFileAsync(ffmpegPath, args, { maxBuffer: 10 * 1024 * 1024 });
}

/**
 * Converts a video segment into a 512x512 Animated WebP (<= 900KB) and optional Ogg Opus audio.
 */
export async function convertVideoToSticker({
  inputPath,
  startTime: rawStart = 0,
  duration: rawDuration = 3,
  includeAudio = true
}) {
  const workDir = path.join(os.tmpdir(), `wa-sticker-${randomUUID()}`);
  await fs.mkdir(workDir, { recursive: true });

  try {
    const mediaInfo = await probeMedia(inputPath);
    if (!mediaInfo.hasVideo) {
      throw new Error('الملف المرفوع لا يحتوي على مسار فيديو صالح.');
    }

    const { startTime, duration } = clampTrimParams(
      Number(rawStart),
      Number(rawDuration),
      mediaInfo.durationSec
    );

    let bestWebpBuffer = null;
    let presetUsed = null;

    for (const preset of COMPRESSION_LADDER) {
      const candidatePath = path.join(workDir, `sticker-${preset.fps}-${preset.quality}.webp`);
      await renderAnimatedWebPFromVideo({
        inputPath,
        outputPath: candidatePath,
        startTime,
        duration,
        fps: preset.fps,
        quality: preset.quality
      });

      const rawBuffer = await fs.readFile(candidatePath);
      const taggedBuffer = await attachStickerExif(rawBuffer);

      if (!bestWebpBuffer || taggedBuffer.length < bestWebpBuffer.length) {
        bestWebpBuffer = taggedBuffer;
        presetUsed = preset;
      }

      if (taggedBuffer.length <= TARGET_SIZE_BYTES) {
        break;
      }
    }

    if (!bestWebpBuffer || bestWebpBuffer.length === 0) {
      throw new Error('فشل تحويل الفيديو إلى ملصق WebP متحرك.');
    }

    if (bestWebpBuffer.length > MAX_SIZE_BYTES) {
      const kb = Math.round(bestWebpBuffer.length / 1024);
      throw new Error(
        `حجم الملصق الناتج (${kb} KB) يتجاوز الحد الأقصى المسموح به (900 KB). يرجى تقليل المدة.`
      );
    }

    let audioBuffer = null;
    if (includeAudio && mediaInfo.hasAudio) {
      const audioPath = path.join(workDir, 'sound.ogg');
      await extractOpusAudio({
        inputPath,
        outputPath: audioPath,
        startTime,
        duration
      });
      audioBuffer = await fs.readFile(audioPath);
    }

    return {
      webpBuffer: bestWebpBuffer,
      audioBuffer,
      hasAudio: Boolean(audioBuffer),
      sourceHasAudio: mediaInfo.hasAudio,
      startTime,
      duration,
      webpSizeBytes: bestWebpBuffer.length,
      audioSizeBytes: audioBuffer ? audioBuffer.length : 0,
      presetUsed
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch((err) => {
      console.error('[MediaConverter] Failed to clean temp dir:', workDir, err);
    });
  }
}

/**
 * Converts a static image + separate audio file into a 2-second looped Animated WebP
 * + Ogg Opus audio track (capped to 6s).
 */
export async function convertImageAudioToSticker({ imagePath, audioPath }) {
  const workDir = path.join(os.tmpdir(), `wa-img-sticker-${randomUUID()}`);
  await fs.mkdir(workDir, { recursive: true });

  try {
    const audioInfo = await probeMedia(audioPath);
    if (!audioInfo.hasAudio) {
      throw new Error('ملف الصوت المرفوع لا يحتوي على مسار صوتي صالح.');
    }

    const audioDuration = audioInfo.durationSec
      ? Math.min(10, Math.max(1, Number(audioInfo.durationSec.toFixed(2))))
      : 3;

    let bestWebpBuffer = null;
    for (const quality of [70, 50, 35, 25]) {
      const webpPath = path.join(workDir, `img-${quality}.webp`);
      await renderAnimatedWebPFromImage({
        imagePath,
        outputPath: webpPath,
        duration: 2,
        fps: 10,
        quality
      });
      const tagged = await attachStickerExif(await fs.readFile(webpPath));
      if (!bestWebpBuffer || tagged.length < bestWebpBuffer.length) {
        bestWebpBuffer = tagged;
      }
      if (tagged.length <= TARGET_SIZE_BYTES) {
        break;
      }
    }

    if (!bestWebpBuffer || bestWebpBuffer.length > MAX_SIZE_BYTES) {
      throw new Error('حجم الصورة بعد التحويل يتجاوز الحد المسموح به (900 KB).');
    }

    const oggPath = path.join(workDir, 'sound.ogg');
    await extractOpusAudio({
      inputPath: audioPath,
      outputPath: oggPath,
      startTime: 0,
      duration: audioDuration
    });
    const audioBuffer = await fs.readFile(oggPath);

    return {
      webpBuffer: bestWebpBuffer,
      audioBuffer,
      hasAudio: true,
      sourceHasAudio: true,
      startTime: 0,
      duration: audioDuration,
      webpSizeBytes: bestWebpBuffer.length,
      audioSizeBytes: audioBuffer.length,
      presetUsed: { fps: 10, quality: 70 }
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch((err) => {
      console.error('[MediaConverter] Failed to clean temp dir:', workDir, err);
    });
  }
}
