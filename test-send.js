import 'dotenv/config';
import { execFileSync } from 'child_process';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import ffmpegPath from 'ffmpeg-static';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import { convertVideoToSticker } from './lib/mediaConverter.js';
import { sendSoundSticker } from './lib/soundSticker.js';

function getDataRoot() {
  return path.resolve(process.cwd(), process.env.DATA_DIR || './data');
}

async function createSampleVideoIfNeeded(customPath) {
  if (customPath) {
    return { videoPath: path.resolve(customPath), generated: false };
  }
  const tmpPath = path.join(os.tmpdir(), 'sound-sticker-test-sample.mp4');
  console.log('[test-send] No video path passed; generating a 3s sample MP4 with audio...');
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=3:size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=523.25:duration=3',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    tmpPath
  ], { stdio: 'ignore' });
  return { videoPath: tmpPath, generated: true };
}

async function main() {
  const { videoPath, generated } = await createSampleVideoIfNeeded(process.argv[2]);

  try {
    console.log(`[test-send] Converting: ${videoPath}`);
    const converted = await convertVideoToSticker({
      inputPath: videoPath,
      startTime: 0,
      duration: 3,
      includeAudio: true
    });

    console.log(
      `[test-send] Converted WebP=${Math.round(converted.webpSizeBytes / 1024)}KB, ` +
      `OpusAudio=${Math.round(converted.audioSizeBytes / 1024)}KB, duration=${converted.duration}s`
    );

    const authDir = path.join(getDataRoot(), 'auth_session');
    await fs.mkdir(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();
    const logger = pino({ level: 'warn' });

    await new Promise((resolve, reject) => {
      const connect = () => {
        const sock = makeWASocket({
          version,
          auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger)
          },
          logger,
          browser: Browsers.macOS('Chrome'),
          syncFullHistory: false,
          markOnlineOnConnect: false
        });

        sock.ev.on('creds.update', saveCreds);
        sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
          if (qr) {
            console.log('[test-send] Scan QR to connect:');
            console.log(await QRCode.toString(qr, { type: 'terminal', small: true }));
          }

          if (connection === 'open') {
            try {
              const selfJid = jidNormalizedUser(sock.user.id);
              console.log(`[test-send] Connected as ${selfJid}. Sending Sound Sticker to self...`);
              const res = await sendSoundSticker(
                sock,
                selfJid,
                converted.webpBuffer,
                converted.audioBuffer,
                converted.duration
              );
              console.log('[test-send] Sound Sticker sent successfully:', res);
              setTimeout(() => {
                sock.ws?.close();
                resolve();
              }, 1500);
            } catch (err) {
              reject(err);
            }
          }

          if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            if (code === DisconnectReason.restartRequired) {
              connect();
            } else if (code === DisconnectReason.loggedOut) {
              reject(new Error('Session logged out. Please re-authenticate via /admin or QR.'));
            }
          }
        });
      };

      connect();
    });
  } finally {
    if (generated) {
      await fs.unlink(videoPath).catch(() => {});
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[test-send] Failed:', err);
    process.exit(1);
  });
