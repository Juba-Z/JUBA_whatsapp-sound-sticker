import { promises as fs } from 'fs';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import { installRawMessageEncodeHook, sendSoundSticker } from './soundSticker.js';

export function getDataRoot() {
  return path.resolve(process.cwd(), process.env.DATA_DIR || './data');
}

const MAX_BACKOFF_MS = 30000;

export function normalizeWhatsAppPhone(rawPhone, rawCountryCode = '') {
  const ascii = String(rawPhone || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

  let digits = ascii.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  const cc = String(rawCountryCode || '').replace(/\D/g, '');
  if (cc) {
    if (digits.startsWith('0')) {
      digits = cc + digits.slice(1);
    } else if (!digits.startsWith(cc) && digits.length <= 10) {
      digits = cc + digits;
    }
  }

  if (digits.length < 8 || digits.length > 15) {
    throw new Error('رقم الهاتف غير صالح. يرجى إدخال رقم واتساب صحيح.');
  }

  return digits;
}

function formatPairingCode(code) {
  const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

function describeDisconnectReason(statusCode, rawError) {
  const msg = rawError?.message || '';
  switch (statusCode) {
    case DisconnectReason.loggedOut:
      return 'تم تسجيل الخروج من واتساب. امسح رمز QR أو اطلب رمز اقتران جديد.';
    case DisconnectReason.connectionClosed:
      return 'انقطع الاتصال بخوادم واتساب، جاري إعادة المحاولة...';
    case DisconnectReason.connectionLost:
      return 'فقد الاتصال بالإنترنت أو بخوادم واتساب، جاري إعادة الاتصال...';
    case DisconnectReason.connectionReplaced:
      return 'تم فتح الجلسة من مكان آخر أو استبدال الاتصال.';
    case DisconnectReason.timedOut:
      return 'انتهت مهلة الاتصال بخوادم واتساب، جاري إعادة المحاولة...';
    case DisconnectReason.restartRequired:
      return 'يتطلب واتساب إعادة تشغيل الجلسة لإكمال الربط...';
    case DisconnectReason.badSession:
      return 'ملف الجلسة تالف. تم إعادة ضبط الجلسة لتوليد رمز QR جديد.';
    default:
      return msg ? `خطأ في الاتصال (${statusCode ?? 'unknown'}): ${msg}` : 'حدث خطأ غير متوقع في الاتصال.';
  }
}

class WhatsAppSession {
  constructor() {
    this.sock = null;
    this.status = 'connecting'; // connecting | qr | pairing | connected | disconnected | error
    this.qrCodeDataUrl = null;
    this.pairingCode = null;
    this.user = null;
    this.lastError = null;
    this.lastErrorCode = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.isStarting = false;
    this.isLoggingOut = false;
    this.socketGeneration = 0;
    this.updatedAt = new Date().toISOString();
    this.logger = pino({ level: 'warn' });
  }

  getAuthDir() {
    return path.join(getDataRoot(), 'auth_session');
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _teardownSocket() {
    this._clearReconnectTimer();
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners();
        this.sock.ws?.close();
      } catch (err) {
        console.error('[WhatsApp] Socket close error:', err?.message || err);
      }
      this.sock = null;
    }
  }

  async init() {
    if (this.isStarting || this.isLoggingOut) return;

    installRawMessageEncodeHook();
    this.isStarting = true;
    this._clearReconnectTimer();
    this._teardownSocket();

    const generation = ++this.socketGeneration;
    this.status = 'connecting';
    this.lastError = null;
    this.lastErrorCode = null;
    this.updatedAt = new Date().toISOString();

    const authDir = this.getAuthDir();

    try {
      await fs.mkdir(authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(authDir);

      let version;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch (verErr) {
        console.warn('[WhatsApp] Version fetch fallback:', verErr?.message || verErr);
      }

      if (generation !== this.socketGeneration || this.isLoggingOut) {
        return;
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, this.logger)
        },
        logger: this.logger,
        browser: Browsers.macOS('Chrome'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        printQRInTerminal: false,
        connectTimeoutMs: 30000
      });

      this.sock = sock;

      sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch (err) {
          console.error('[WhatsApp] Save credentials failed:', err?.message || err);
        }
      });

      sock.ev.on('connection.update', async (update) => {
        if (generation !== this.socketGeneration) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrCodeDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: { dark: '#08090B', light: '#FFFFFF' }
            });
            if (!this.pairingCode) {
              this.status = 'qr';
            }
            this.lastError = null;
            this.lastErrorCode = null;
            this.updatedAt = new Date().toISOString();
          } catch (qrErr) {
            this.lastError = `تعذر توليد رمز QR: ${qrErr.message}`;
            this.updatedAt = new Date().toISOString();
          }
        }

        if (connection === 'connecting') {
          if (this.status !== 'qr' && this.status !== 'pairing') {
            this.status = 'connecting';
            this.updatedAt = new Date().toISOString();
          }
        }

        if (connection === 'open') {
          this.reconnectAttempts = 0;
          this.status = 'connected';
          this.qrCodeDataUrl = null;
          this.pairingCode = null;
          this.lastError = null;
          this.lastErrorCode = null;

          const rawId = sock.user?.id || state.creds.me?.id || '';
          const normalizedJid = rawId ? jidNormalizedUser(rawId) : null;
          this.user = {
            id: normalizedJid,
            name: sock.user?.name || state.creds.me?.name || 'حسابي',
            phone: normalizedJid ? normalizedJid.split('@')[0] : null
          };
          this.updatedAt = new Date().toISOString();
          console.log('[WhatsApp] Connected.');
        }

        if (connection === 'close') {
          if (this.isLoggingOut) return;

          const rawError = lastDisconnect?.error;
          const statusCode = rawError?.output?.statusCode ?? rawError?.statusCode ?? null;
          this.lastError = describeDisconnectReason(statusCode, rawError);
          this.lastErrorCode = statusCode;
          this.user = null;

          if (statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.badSession) {
            this.qrCodeDataUrl = null;
            this.pairingCode = null;
            this.status = statusCode === DisconnectReason.loggedOut ? 'disconnected' : 'error';
            this.updatedAt = new Date().toISOString();
            await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
            this._scheduleReconnect(1000);
            return;
          }

          if (statusCode === DisconnectReason.connectionReplaced) {
            this.qrCodeDataUrl = null;
            this.pairingCode = null;
            this.status = 'error';
            this.updatedAt = new Date().toISOString();
            return;
          }

          if (statusCode === DisconnectReason.restartRequired) {
            this.status = 'connecting';
            this.updatedAt = new Date().toISOString();
            this._scheduleReconnect(500);
            return;
          }

          this.status = 'connecting';
          this.updatedAt = new Date().toISOString();
          const delayMs = Math.min(MAX_BACKOFF_MS, 2000 * Math.pow(2, this.reconnectAttempts));
          this.reconnectAttempts += 1;
          this._scheduleReconnect(delayMs);
        }
      });
    } catch (err) {
      console.error('[WhatsApp] Init error:', err?.message || err);
      this.status = 'error';
      this.lastError = `فشل تهيئة الاتصال: ${err.message}`;
      this.updatedAt = new Date().toISOString();

      const delayMs = Math.min(MAX_BACKOFF_MS, 2000 * Math.pow(2, this.reconnectAttempts));
      this.reconnectAttempts += 1;
      this._scheduleReconnect(delayMs);
    } finally {
      this.isStarting = false;
    }
  }

  _scheduleReconnect(delayMs) {
    if (this.isLoggingOut) return;
    this._clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.init().catch((err) => {
        console.error('[WhatsApp] Reconnect failed:', err?.message || err);
      });
    }, delayMs);
  }

  async _waitForPairingReadiness(timeoutMs = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (this.status === 'connected') {
        throw new Error('حسابك متصل بالفعل.');
      }
      if (this.sock && (this.status === 'qr' || this.status === 'pairing' || this.qrCodeDataUrl)) {
        return;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!this.sock) {
      throw new Error('جاري الاتصال بخوادم واتساب، انتظر لحظة وحاول مجدداً.');
    }
  }

  async requestPairingCode(rawPhone, countryCode = '') {
    const digits = normalizeWhatsAppPhone(rawPhone, countryCode);
    await this._waitForPairingReadiness();

    if (this.sock.authState?.creds?.registered) {
      throw new Error('الجلسة مسجلة بالفعل. سجل الخروج أولاً لربط رقم آخر.');
    }

    try {
      const code = await this.sock.requestPairingCode(digits);
      const formatted = formatPairingCode(code);
      this.pairingCode = formatted;
      this.status = 'pairing';
      this.lastError = null;
      this.updatedAt = new Date().toISOString();
      return formatted;
    } catch (err) {
      this.lastError = `فشل طلب رمز الاقتران: ${err.message}`;
      this.updatedAt = new Date().toISOString();
      throw new Error(this.lastError);
    }
  }

  async reconnectFresh() {
    this.reconnectAttempts = 0;
    this.qrCodeDataUrl = null;
    this.pairingCode = null;
    this.lastError = null;
    this.lastErrorCode = null;
    this._teardownSocket();
    await this.init();
  }

  async logout() {
    this.isLoggingOut = true;
    this._clearReconnectTimer();
    this.socketGeneration += 1;

    try {
      if (this.sock) {
        try {
          await this.sock.logout();
        } catch (err) {
          console.warn('[WhatsApp] Logout warning:', err?.message || err);
        }
      }
      this._teardownSocket();
      await fs.rm(this.getAuthDir(), { recursive: true, force: true });

      this.status = 'disconnected';
      this.qrCodeDataUrl = null;
      this.pairingCode = null;
      this.user = null;
      this.lastError = null;
      this.lastErrorCode = null;
      this.reconnectAttempts = 0;
      this.updatedAt = new Date().toISOString();
    } finally {
      this.isLoggingOut = false;
    }

    await this.init();
  }

  async sendSticker({ toSelf = false, rawPhone = '', countryCode = '', webpBuffer, audioBuffer = null, duration = 3 }) {
    if (this.status !== 'connected' || !this.sock || !this.user?.id) {
      throw new Error('حسابك غير متصل بواتساب حالياً. يرجى مسح رمز QR أو إدخال رمز الاقتران أولاً.');
    }

    let targetJid;
    let targetPhone;

    if (toSelf) {
      targetJid = jidNormalizedUser(this.user.id);
      targetPhone = this.user.phone;
    } else {
      const digits = normalizeWhatsAppPhone(rawPhone, countryCode);
      targetPhone = digits;

      if (digits === this.user.phone) {
        targetJid = jidNormalizedUser(this.user.id);
      } else {
        targetJid = `${digits}@s.whatsapp.net`;
        try {
          const lookup = await this.sock.onWhatsApp(digits);
          const match = Array.isArray(lookup) ? lookup[0] : null;
          if (match && match.exists === false) {
            throw new Error('هذا الرقم غير مسجل على واتساب.');
          }
          if (match?.exists && match?.jid) {
            targetJid = match.jid;
          } else if (Array.isArray(lookup) && lookup.length === 0) {
            throw new Error('هذا الرقم غير مسجل على واتساب.');
          }
        } catch (err) {
          if (err.message?.includes('غير مسجل على واتساب')) {
            throw err;
          }
          console.warn('[WhatsApp] onWhatsApp fallback:', err?.message || err);
        }
      }
    }

    const res = await sendSoundSticker(
      this.sock,
      targetJid,
      webpBuffer,
      audioBuffer,
      duration
    );

    return {
      messageId: res.messageId,
      targetJid,
      phone: targetPhone,
      isSoundSticker: res.isSoundSticker
    };
  }

  getStatus() {
    return {
      status: this.status,
      connected: this.status === 'connected',
      qrCodeDataUrl: this.qrCodeDataUrl,
      pairingCode: this.pairingCode,
      user: this.user,
      lastError: this.lastError,
      lastErrorCode: this.lastErrorCode,
      soundStickerSupported: true,
      updatedAt: this.updatedAt
    };
  }
}

export const whatsappSession = new WhatsAppSession();
