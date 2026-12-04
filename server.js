import 'dotenv/config';
import { randomUUID } from 'crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { promises as fs } from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { convertImageAudioToSticker, convertVideoToSticker } from './lib/mediaConverter.js';
import { normalizeWhatsAppPhone, sessionManager } from './lib/sessionManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const UPLOAD_DIR = path.join(os.tmpdir(), 'wa-sound-sticker-uploads');

await fs.mkdir(UPLOAD_DIR, { recursive: true });
await sessionManager.init();

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.opus']);
const AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/opus'
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `${randomUUID()}${ext}`);
    }
  }),
  limits: {
    fileSize: MAX_UPLOAD_BYTES
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();

    if (file.fieldname === 'video') {
      if (VIDEO_EXTS.has(ext) || VIDEO_MIMES.has(mime)) return cb(null, true);
      return cb(new Error('صيغة الفيديو غير مدعومة. الصيغ المسموحة: MP4 و MOV و WebM.'));
    }
    if (file.fieldname === 'image') {
      if (IMAGE_EXTS.has(ext) || IMAGE_MIMES.has(mime)) return cb(null, true);
      return cb(new Error('صيغة الصورة غير مدعومة. الصيغ المسموحة: PNG و JPG و WebP.'));
    }
    if (file.fieldname === 'audio') {
      if (AUDIO_EXTS.has(ext) || AUDIO_MIMES.has(mime)) return cb(null, true);
      return cb(new Error('صيغة الصوت غير مدعومة. الصيغ المسموحة: MP3 و WAV و OGG و M4A و AAC.'));
    }
    return cb(new Error('حقل الملف غير معروف.'));
  }
});

const sendStickerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX || 30),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    error: 'تم تجاوز الحد المسموح به من الطلبات. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.'
  }
});

const stickerUploadFields = upload.fields([
  { name: 'video', maxCount: 1 },
  { name: 'image', maxCount: 1 },
  { name: 'audio', maxCount: 1 }
]);

function getTempUploadPaths(req) {
  return [
    req.files?.video?.[0]?.path,
    req.files?.image?.[0]?.path,
    req.files?.audio?.[0]?.path
  ].filter(Boolean);
}

async function cleanupTempPaths(paths) {
  await Promise.all(
    paths.map((p) =>
      fs.unlink(p).catch((err) => {
        if (err.code !== 'ENOENT') {
          console.error('[Upload Cleanup] Failed to remove:', p, err);
        }
      })
    )
  );
}

async function convertRequestMedia(req) {
  const videoFile = req.files?.video?.[0];
  const imageFile = req.files?.image?.[0];
  const audioFile = req.files?.audio?.[0];

  if (videoFile) {
    const startTime = Number.parseFloat(req.body?.startTime ?? '0');
    const duration = Number.parseFloat(req.body?.duration ?? '3');
    const includeAudio = String(req.body?.includeAudio ?? 'true') !== 'false';

    return convertVideoToSticker({
      inputPath: videoFile.path,
      startTime,
      duration,
      includeAudio
    });
  }

  if (imageFile && audioFile) {
    return convertImageAudioToSticker({
      imagePath: imageFile.path,
      audioPath: audioFile.path
    });
  }

  const err = new Error('يرجى رفع ملف فيديو، أو رفع صورة مع ملف صوتي.');
  err.statusCode = 400;
  throw err;
}

function getSessionIdFromReq(req) {
  return String(req.headers['x-session-id'] || req.body?.sessionId || '').trim();
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (_req, res) => {
  res.redirect('/');
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, activeSessions: sessionManager.getActiveCount() });
});

app.get('/api/status', async (req, res) => {
  try {
    const session = await sessionManager.getOrCreateSession(getSessionIdFromReq(req));
    res.json(session.getStatus());
  } catch (err) {
    console.error('[API /api/status] Error:', err);
    res.status(503).json({ ok: false, error: err.message || 'تعذر تهيئة الجلسة.' });
  }
});

app.post('/api/pair', async (req, res) => {
  try {
    const session = await sessionManager.getOrCreateSession(getSessionIdFromReq(req));
    const pairingCode = await session.requestPairingCode(
      req.body?.phoneNumber,
      req.body?.countryCode ?? ''
    );
    res.json({ ok: true, sessionId: session.sessionId, pairingCode });
  } catch (err) {
    console.error('[API /api/pair] Error:', err);
    res.status(400).json({ ok: false, error: err.message || 'فشل طلب رمز الاقتران.' });
  }
});

app.post('/api/reconnect', async (req, res) => {
  try {
    const session = await sessionManager.getOrCreateSession(getSessionIdFromReq(req));
    await session.reconnectFresh();
    res.json({ ok: true, sessionId: session.sessionId });
  } catch (err) {
    console.error('[API /api/reconnect] Error:', err);
    res.status(500).json({ ok: false, error: err.message || 'فشل إعادة الاتصال.' });
  }
});

app.post('/api/logout', async (req, res) => {
  try {
    const session = await sessionManager.getOrCreateSession(getSessionIdFromReq(req));
    await session.logout();
    res.json({ ok: true, sessionId: session.sessionId });
  } catch (err) {
    console.error('[API /api/logout] Error:', err);
    res.status(500).json({ ok: false, error: err.message || 'فشل تسجيل الخروج.' });
  }
});

app.post('/api/send-sticker', sendStickerLimiter, stickerUploadFields, async (req, res) => {
  const tempPaths = getTempUploadPaths(req);

  try {
    const session = await sessionManager.getOrCreateSession(getSessionIdFromReq(req));
    if (session.status !== 'connected') {
      return res.status(409).json({
        ok: false,
        error: 'حسابك غير متصل بواتساب حالياً. امسح رمز QR أو اطلب رمز الاقتران أولاً.'
      });
    }

    const toSelf = String(req.body?.toSelf ?? 'false') === 'true';
    const rawPhone = req.body?.phoneNumber ?? '';
    const countryCode = req.body?.countryCode ?? '';

    if (!toSelf) {
      normalizeWhatsAppPhone(rawPhone, countryCode);
    }

    const converted = await convertRequestMedia(req);
    const sent = await session.sendSticker({
      toSelf,
      rawPhone,
      countryCode,
      webpBuffer: converted.webpBuffer,
      audioBuffer: converted.audioBuffer,
      duration: converted.duration
    });

    return res.json({
      ok: true,
      sessionId: session.sessionId,
      phone: sent.phone,
      targetJid: sent.targetJid,
      messageId: sent.messageId,
      isSoundSticker: sent.isSoundSticker,
      hasAudio: converted.hasAudio,
      sourceHasAudio: converted.sourceHasAudio,
      sizeKB: Math.round((converted.webpSizeBytes / 1024) * 10) / 10,
      audioSizeKB: converted.audioSizeBytes ? Math.round((converted.audioSizeBytes / 1024) * 10) / 10 : 0,
      duration: converted.duration,
      previewDataUrl: `data:image/webp;base64,${converted.webpBuffer.toString('base64')}`,
      audioDataUrl: converted.audioBuffer
        ? `data:audio/ogg;base64,${converted.audioBuffer.toString('base64')}`
        : null
    });
  } catch (err) {
    console.error('[API /api/send-sticker] Error:', err);
    const status = err.statusCode || (err.message?.includes('رقم') ? 400 : 500);
    return res.status(status).json({
      ok: false,
      error: err.message || 'حدث خطأ أثناء تحويل الملف أو إرساله على واتساب.'
    });
  } finally {
    await cleanupTempPaths(tempPaths);
  }
});

app.use((err, _req, res, _next) => {
  console.error('[Express Error]', err);
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        ok: false,
        error: 'حجم الملف يتجاوز الحد الأقصى المسموح به (30 ميجابايت).'
      });
    }
    return res.status(400).json({ ok: false, error: `خطأ في رفع الملف: ${err.message}` });
  }
  return res.status(400).json({ ok: false, error: err.message || 'طلب غير صالح.' });
});

app.listen(PORT, () => {
  console.log(`[Server] Multi-User WhatsApp Sound Sticker App running at http://localhost:${PORT}`);
});
