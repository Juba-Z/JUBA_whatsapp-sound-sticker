import 'dotenv/config';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import express from 'express';
import { promises as fs } from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import QRCode from 'qrcode';
import { fileURLToPath } from 'url';
import { addContact, deleteContact, listContacts } from './lib/contactsStore.js';
import { convertImageAudioToSticker, convertVideoToSticker } from './lib/mediaConverter.js';
import { normalizeWhatsAppPhone, whatsappSession } from './lib/sessionManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = String(process.env.HOST || '127.0.0.1').trim();
const IS_LAN_MODE = HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1';
const ACCESS_PIN = String(process.env.ACCESS_PIN || '').trim();

if (IS_LAN_MODE && !ACCESS_PIN) {
  console.error(
    '\n[Security] Refusing to start in LAN mode (HOST=' + HOST + ') without ACCESS_PIN in .env.\n' +
    '[أمان] لا يمكن تشغيل الخادم على الشبكة المحلية بدون تعيين ACCESS_PIN في ملف .env.\n' +
    'Set ACCESS_PIN=your-secret-pin in .env (or use HOST=127.0.0.1 for local-only access).\n'
  );
  process.exit(1);
}

const COOKIE_NAME = 'juba_auth';
const COOKIE_SECRET = createHmac('sha256', randomBytes(32))
  .update(ACCESS_PIN || 'local')
  .digest('hex');

function signAuthCookieValue() {
  const payload = `ok.${Date.now()}`;
  const sig = createHmac('sha256', COOKIE_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function parseCookies(headerValue) {
  const result = {};
  if (!headerValue) return result;
  for (const part of String(headerValue).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isRequestAuthenticated(req) {
  if (!IS_LAN_MODE) return true;
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[COOKIE_NAME];
  if (!raw) return false;
  const parts = raw.split('.');
  if (parts.length !== 3) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expectedSig = createHmac('sha256', COOKIE_SECRET).update(payload).digest('hex');
  return safeEqualString(parts[2], expectedSig);
}

function requirePinIfLan(req, res, next) {
  if (!IS_LAN_MODE || isRequestAuthenticated(req)) {
    return next();
  }
  return res.status(401).json({
    ok: false,
    code: 'PIN_REQUIRED',
    error: 'يرجى إدخال رمز الدخول (PIN) للمتابعة.'
  });
}

function getLanIPv4Addresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    if (!Array.isArray(list)) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const UPLOAD_DIR = path.join(os.tmpdir(), 'wa-sound-sticker-uploads');
await fs.mkdir(UPLOAD_DIR, { recursive: true });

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
          console.error('[Upload Cleanup] Failed to remove temp file:', err?.message || err);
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

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Public health & PIN auth endpoints
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, connected: whatsappSession.status === 'connected' });
});

app.get('/api/auth/status', (req, res) => {
  res.json({
    pinRequired: IS_LAN_MODE,
    authenticated: isRequestAuthenticated(req)
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!IS_LAN_MODE) {
    return res.json({ ok: true, pinRequired: false, authenticated: true });
  }
  const candidate = String(req.body?.pin || '').trim();
  if (!safeEqualString(candidate, ACCESS_PIN)) {
    return res.status(401).json({ ok: false, error: 'رمز الدخول (PIN) غير صحيح.' });
  }
  const token = signAuthCookieValue();
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`
  );
  return res.json({ ok: true, pinRequired: true, authenticated: true });
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
  return res.json({ ok: true });
});

// Protect all remaining /api routes when running in LAN mode
app.use('/api', requirePinIfLan);

app.get('/api/status', (_req, res) => {
  res.json(whatsappSession.getStatus());
});

app.post('/api/pair', async (req, res) => {
  try {
    const pairingCode = await whatsappSession.requestPairingCode(
      req.body?.phoneNumber,
      req.body?.countryCode ?? ''
    );
    res.json({ ok: true, pairingCode });
  } catch (err) {
    console.error('[API /api/pair] Error:', err?.message || err);
    res.status(400).json({ ok: false, error: err.message || 'فشل طلب رمز الاقتران.' });
  }
});

app.post('/api/reconnect', async (_req, res) => {
  try {
    await whatsappSession.reconnectFresh();
    res.json({ ok: true });
  } catch (err) {
    console.error('[API /api/reconnect] Error:', err?.message || err);
    res.status(500).json({ ok: false, error: err.message || 'فشل إعادة الاتصال.' });
  }
});

app.post('/api/logout', async (_req, res) => {
  try {
    await whatsappSession.logout();
    res.json({ ok: true });
  } catch (err) {
    console.error('[API /api/logout] Error:', err?.message || err);
    res.status(500).json({ ok: false, error: err.message || 'فشل تسجيل الخروج.' });
  }
});

// Saved contacts CRUD
app.get('/api/contacts', async (_req, res) => {
  try {
    const contacts = await listContacts();
    res.json({ ok: true, contacts });
  } catch (err) {
    console.error('[API GET /api/contacts] Error:', err?.message || err);
    res.status(500).json({ ok: false, error: 'تعذر قراءة جهات الاتصال المحفوظة.' });
  }
});

app.post('/api/contacts', async (req, res) => {
  try {
    const contact = await addContact({
      name: req.body?.name,
      countryCode: req.body?.countryCode ?? '',
      phone: req.body?.phone
    });
    res.status(201).json({ ok: true, contact });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'تعذر حفظ جهة الاتصال.' });
  }
});

app.delete('/api/contacts/:id', async (req, res) => {
  try {
    const removed = await deleteContact(req.params.id);
    if (!removed) {
      return res.status(404).json({ ok: false, error: 'جهة الاتصال غير موجودة.' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('[API DELETE /api/contacts] Error:', err?.message || err);
    return res.status(500).json({ ok: false, error: 'تعذر حذف جهة الاتصال.' });
  }
});

// Convert & send Sound Sticker
app.post('/api/send-sticker', stickerUploadFields, async (req, res) => {
  const tempPaths = getTempUploadPaths(req);

  try {
    if (whatsappSession.status !== 'connected') {
      return res.status(409).json({
        ok: false,
        error: 'حسابك غير متصل بواتساب حالياً. امسح رمز QR أو اطلب رمز الاقتران أولاً.'
      });
    }

    const toSelf = String(req.body?.toSelf ?? 'true') === 'true';
    const rawPhone = req.body?.phoneNumber ?? '';
    const countryCode = req.body?.countryCode ?? '';

    if (!toSelf) {
      normalizeWhatsAppPhone(rawPhone, countryCode);
    }

    const converted = await convertRequestMedia(req);
    const sent = await whatsappSession.sendSticker({
      toSelf,
      rawPhone,
      countryCode,
      webpBuffer: converted.webpBuffer,
      audioBuffer: converted.audioBuffer,
      duration: converted.duration
    });

    return res.json({
      ok: true,
      phone: sent.phone,
      targetJid: sent.targetJid,
      messageId: sent.messageId,
      isSoundSticker: sent.isSoundSticker,
      hasAudio: converted.hasAudio,
      sourceHasAudio: converted.sourceHasAudio,
      sizeKB: Math.round((converted.webpSizeBytes / 1024) * 10) / 10,
      audioSizeKB: converted.audioSizeBytes ? Math.round((converted.audioSizeBytes / 1024) * 10) / 10 : 0,
      duration: converted.duration,
      webpDurationSec: converted.webpDurationSec,
      audioDurationSec: converted.audioDurationSec,
      syncDiffMs: converted.syncDiffMs,
      previewDataUrl: `data:image/webp;base64,${converted.webpBuffer.toString('base64')}`
    });
  } catch (err) {
    console.error('[API /api/send-sticker] Error:', err?.message || err);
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
  console.error('[Express Error]', err?.message || err);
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

app.listen(PORT, HOST, async () => {
  console.log(`[Server] JUBA Sound Sticker Studio running at http://localhost:${PORT} (bind: ${HOST})`);

  if (IS_LAN_MODE) {
    const lanIps = getLanIPv4Addresses();
    const primaryLan = lanIps[0];
    if (primaryLan) {
      const lanUrl = `http://${primaryLan}:${PORT}`;
      console.log(`[LAN] Open on your phone: ${lanUrl}`);
      try {
        const qrText = await QRCode.toString(lanUrl, { type: 'terminal', small: true });
        console.log(qrText);
      } catch {
        // Ignore terminal QR rendering issues
      }
    }
    console.log('[Security] LAN access is protected by ACCESS_PIN.');
  }

  whatsappSession.init().catch((err) => {
    console.error('[WhatsApp] Startup init failed:', err?.message || err);
  });
});
