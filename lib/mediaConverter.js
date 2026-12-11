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
const SYNC_WARN_THRESHOLD_MS = 80;

const COMPRESSION_LADDER = [
  { fps: 15, quality: 70 },
  { fps: 12, quality: 55 },
  { fps: 10, quality: 45 },
  { fps: 8, quality: 35 },
  { fps: 6, quality: 25 },
  { fps: 5, quality: 18 }
];

function buildWhatsAppExif({
  packId = 'com.juba.soundsticker.studio',
  packName = 'JUBA Studio',
  publisher = 'JUBA',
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

async function attachStickerExifAndMeasure(webpBuffer, fallbackDurationSec) {
  const img = new WebP.Image();
  await img.load(webpBuffer);

  const frames = Array.isArray(img.frames) ? img.frames : [];
  const totalDelayMs = frames.reduce((sum, fr) => sum + (Number(fr?.delay) || 0), 0);
  const webpDurationSec = totalDelayMs > 0
    ? Number((totalDelayMs / 1000).toFixed(3))
    : Number(fallbackDurationSec);

  img.exif = buildWhatsAppExif();
  const buffer = await img.save(null);

  return {
    buffer,
    webpDurationSec,
    frameCount: frames.length
  };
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
  let duration = Number.isFinite(rawDuration) ? Math.min(10, Math.max(0.5, rawDuration)) : 3;

  if (Number.isFinite(mediaDurationSec) && mediaDurationSec > 0) {
    if (startTime >= mediaDurationSec) {
      startTime = Math.max(0, mediaDurationSec - Math.min(duration, mediaDurationSec));
    }
    const remaining = Math.max(0.2, mediaDurationSec - startTime);
    duration = Math.min(duration, remaining);
  }

  return {
    startTime: Number(startTime.toFixed(3)),
    duration: Number(duration.toFixed(3))
  };
}

async function renderAnimatedWebPFromVideo({ inputPath, outputPath, startTime, duration, fps, quality }) {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path is unavailable.');
  }

  const vf = [
    `fps=${fps}`,
    'scale=512:512:force_original_aspect_ratio=increase',
    'crop=512:512',
    'setsar=1',
    'format=yuva420p'
  ].join(',');

  // Place -ss after -i for frame-accurate seeking matching the audio track
  const args = [
    '-y',
    '-i', inputPath,
    '-ss', String(startTime),
    '-t', String(duration),
    '-vf', vf,
    '-r', String(fps),
    '-vsync', 'cfr',
    '-vcodec', 'libwebp',
    '-lossless', '0',
    '-compression_level', '6',
    '-q:v', String(quality),
    '-loop', '0',
    '-preset', 'default',
    '-an',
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
    'scale=512:512:force_original_aspect_ratio=increase',
    'crop=512:512',
    'setsar=1',
    'format=yuva420p'
  ].join(',');

  const args = [
    '-y',
    '-loop', '1',
    '-t', String(duration),
    '-i', imagePath,
    '-vf', vf,
    '-r', String(fps),
    '-vsync', 'cfr',
    '-vcodec', 'libwebp',
    '-lossless', '0',
    '-compression_level', '6',
    '-q:v', String(quality),
    '-loop', '0',
    '-preset', 'default',
    '-an',
    outputPath
  ];

  await execFileAsync(ffmpegPath, args, { maxBuffer: 20 * 1024 * 1024 });
}

async function extractSyncedOpusAudio({ inputPath, outputPath, startTime = 0, targetDuration }) {
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary path is unavailable.');
  }

  const startStr = Number(startTime).toFixed(3);
  const durStr = Number(targetDuration).toFixed(3);

  // Sample-accurate trim after -i, reset PTS, pad if short, and trim/cap to exact WebP duration
  const args = [
    '-y',
    '-i', inputPath,
    '-vn',
    '-af', `atrim=start=${startStr}:duration=${durStr},asetpts=PTS-STARTPTS,apad,atrim=0:${durStr}`,
    '-t', durStr,
    '-avoid_negative_ts', 'make_zero',
    '-ar', '48000',
    '-ac', '1',
    '-c:a', 'libopus',
    '-b:a', '64k',
    '-f', 'ogg',
    outputPath
  ];

  await execFileAsync(ffmpegPath, args, { maxBuffer: 10 * 1024 * 1024 });
}

function logDevSyncCheck(webpDurationSec, audioDurationSec) {
  if (process.env.NODE_ENV === 'production') return null;
  if (!Number.isFinite(webpDurationSec) || !Number.isFinite(audioDurationSec)) return null;

  const diffMs = Math.round(Math.abs(webpDurationSec - audioDurationSec) * 1000);
  console.log(
    `[Sync] webpDuration=${webpDurationSec.toFixed(3)}s | audioDuration=${audioDurationSec.toFixed(3)}s | diff=${diffMs}ms`
  );
  if (diffMs > SYNC_WARN_THRESHOLD_MS) {
    console.warn(`[Sync] Warning: audio/video duration diff (${diffMs}ms) exceeds ${SYNC_WARN_THRESHOLD_MS}ms`);
  }
  return diffMs;
}

/**
 * Converts a video segment into a 512x512 Animated WebP (<= 900KB) and frame-synced Ogg Opus audio.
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

    let bestResult = null;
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
      const measured = await attachStickerExifAndMeasure(rawBuffer, duration);

      if (!bestResult || measured.buffer.length < bestResult.buffer.length) {
        bestResult = measured;
        presetUsed = preset;
      }

      if (measured.buffer.length <= TARGET_SIZE_BYTES) {
        break;
      }
    }

    if (!bestResult || bestResult.buffer.length === 0) {
      throw new Error('فشل تحويل الفيديو إلى ملصق WebP متحرك.');
    }

    if (bestResult.buffer.length > MAX_SIZE_BYTES) {
      const kb = Math.round(bestResult.buffer.length / 1024);
      throw new Error(
        `حجم الملصق الناتج (${kb} KB) يتجاوز الحد الأقصى المسموح به (900 KB). يرجى تقليل المدة.`
      );
    }

    const webpDurationSec = bestResult.webpDurationSec;
    let audioBuffer = null;
    let audioDurationSec = null;
    let syncDiffMs = null;

    if (includeAudio && mediaInfo.hasAudio) {
      const audioPath = path.join(workDir, 'sound.ogg');
      await extractSyncedOpusAudio({
        inputPath,
        outputPath: audioPath,
        startTime,
        targetDuration: webpDurationSec
      });
      audioBuffer = await fs.readFile(audioPath);

      const audioProbe = await probeMedia(audioPath);
      audioDurationSec = audioProbe.durationSec;
      if (Number.isFinite(audioDurationSec)) {
        syncDiffMs = Math.round(Math.abs(webpDurationSec - audioDurationSec) * 1000);
        logDevSyncCheck(webpDurationSec, audioDurationSec);
      }
    }

    return {
      webpBuffer: bestResult.buffer,
      audioBuffer,
      hasAudio: Boolean(audioBuffer),
      sourceHasAudio: mediaInfo.hasAudio,
      startTime,
      duration: webpDurationSec,
      webpDurationSec,
      audioDurationSec,
      syncDiffMs,
      frameCount: bestResult.frameCount,
      webpSizeBytes: bestResult.buffer.length,
      audioSizeBytes: audioBuffer ? audioBuffer.length : 0,
      presetUsed
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch((err) => {
      console.error('[MediaConverter] Failed to clean temp dir:', err?.message || err);
    });
  }
}

/**
 * Converts a static image + separate audio file into a looped Animated WebP
 * + synced Ogg Opus audio track (capped to 10s).
 */
export async function convertImageAudioToSticker({ imagePath, audioPath }) {
  const workDir = path.join(os.tmpdir(), `wa-img-sticker-${randomUUID()}`);
  await fs.mkdir(workDir, { recursive: true });

  try {
    const audioInfo = await probeMedia(audioPath);
    if (!audioInfo.hasAudio) {
      throw new Error('ملف الصوت المرفوع لا يحتوي على مسار صوتي صالح.');
    }

    const targetDuration = audioInfo.durationSec
      ? Math.min(10, Math.max(0.5, Number(audioInfo.durationSec.toFixed(3))))
      : 3;

    let bestResult = null;
    for (const quality of [70, 50, 35, 25]) {
      const webpPath = path.join(workDir, `img-${quality}.webp`);
      await renderAnimatedWebPFromImage({
        imagePath,
        outputPath: webpPath,
        duration: targetDuration,
        fps: 10,
        quality
      });
      const measured = await attachStickerExifAndMeasure(await fs.readFile(webpPath), targetDuration);
      if (!bestResult || measured.buffer.length < bestResult.buffer.length) {
        bestResult = measured;
      }
      if (measured.buffer.length <= TARGET_SIZE_BYTES) {
        break;
      }
    }

    if (!bestResult || bestResult.buffer.length > MAX_SIZE_BYTES) {
      throw new Error('حجم الصورة بعد التحويل يتجاوز الحد المسموح به (900 KB).');
    }

    const webpDurationSec = bestResult.webpDurationSec;
    const oggPath = path.join(workDir, 'sound.ogg');
    await extractSyncedOpusAudio({
      inputPath: audioPath,
      outputPath: oggPath,
      startTime: 0,
      targetDuration: webpDurationSec
    });
    const audioBuffer = await fs.readFile(oggPath);
    const audioProbe = await probeMedia(oggPath);
    const audioDurationSec = audioProbe.durationSec;
    const syncDiffMs = Number.isFinite(audioDurationSec)
      ? Math.round(Math.abs(webpDurationSec - audioDurationSec) * 1000)
      : null;
    logDevSyncCheck(webpDurationSec, audioDurationSec);

    return {
      webpBuffer: bestResult.buffer,
      audioBuffer,
      hasAudio: true,
      sourceHasAudio: true,
      startTime: 0,
      duration: webpDurationSec,
      webpDurationSec,
      audioDurationSec,
      syncDiffMs,
      frameCount: bestResult.frameCount,
      webpSizeBytes: bestResult.buffer.length,
      audioSizeBytes: audioBuffer.length,
      presetUsed: { fps: 10, quality: 70 }
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch((err) => {
      console.error('[MediaConverter] Failed to clean temp dir:', err?.message || err);
    });
  }
}
