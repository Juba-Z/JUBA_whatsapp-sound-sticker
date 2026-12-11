# JUBA WhatsApp Sound Sticker

A local Node.js web app for turning short video clips into animated WhatsApp stickers **with real audio** (512x512 animated WebP + Ogg Opus) and sending them straight from your own WhatsApp account to yourself or saved contacts.

No third-party servers, no manual FFmpeg setup — everything runs locally.

## Requirements

- Node.js 20+
- That's it (`ffmpeg-static` and `ffprobe-static` are bundled).

## Running it

Clone the repo:

```bash
git clone https://github.com/Juba-Z/JUBA_whatsapp-sound-sticker.git
cd JUBA_whatsapp-sound-sticker
```

**Windows:** double-click `start.bat`. It installs dependencies on the first run, starts the server, and opens `http://localhost:3000`.

**macOS / Linux:**

```bash
chmod +x start.sh
./start.sh
```

Or just run it manually:

```bash
npm install
npm start
```

For auto-reload while editing:

```bash
npm run dev
```

## Linking WhatsApp

The first time you open the app, scan the QR code from WhatsApp (`Linked Devices` -> `Link a Device`), or switch to the phone-number pairing code tab if you prefer that.

Your session is saved locally in `data/auth_session` and reconnects automatically next time you start the app. Once linked, the pairing panel hides and you just see your connected number.

## Usage

1. Drop or pick a video (`MP4`, `MOV`, or `WebM`, up to 30 MB).
2. Drag the trim handles to pick a clip (up to 10 seconds). The square preview shows the exact `cover` crop that gets sent, and audio duration is matched to the final WebP frame duration so they stay in sync.
3. Choose who gets it:
   - **Message Yourself** (default)
   - Any saved contact (stored locally in `data/contacts.json`)
   - A new number (with an option to save it for next time)
4. Hit send.

## Using it from your phone (same Wi-Fi)

By default the server only binds to `127.0.0.1`. If you want to open it from your phone on the same network:

1. Copy `.env.example` to `.env`:

```env
PORT=3000
HOST=0.0.0.0
ACCESS_PIN=1234
DATA_DIR=./data
```

2. Start the server. It will print your local LAN URL and a terminal QR code you can scan from your phone.
3. Enter your `ACCESS_PIN` on the phone once to unlock the session (stored in a signed `HttpOnly` cookie).

If `HOST` is set to anything other than `127.0.0.1` without an `ACCESS_PIN`, the server refuses to start.

## How the sound sticker part works

Standard Baileys `WAProto` doesn't expose the sound sticker fields yet, so `lib/soundSticker.js` uploads the animated WebP and Ogg Opus audio separately and packs the raw protobuf payload (`Message.field_134 -> field_1 -> field_26 -> StickerMessage.field_26 AudioMessage`) before relaying it.

## Notes

- Don't commit or share `data/` or `.env` (both are gitignored).
- This uses `@whiskeysockets/baileys` (unofficial WhatsApp Web client) and an undocumented protobuf layout for sound stickers. WhatsApp updates can break it at any time — use it for personal stuff at your own risk.
