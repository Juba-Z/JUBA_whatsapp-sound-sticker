import { prepareWAMessageMedia, proto } from '@whiskeysockets/baileys';

let encodeHookInstalled = false;

/**
 * Encodes a non-negative integer or BigInt as an unsigned protobuf LEB128 varint.
 */
export function encodeVarint(value) {
  let v = BigInt(value);
  if (v < 0n) {
    throw new RangeError('Varint value must be non-negative');
  }
  const bytes = [];
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return Buffer.from(bytes);
}

/**
 * Encodes a length-delimited protobuf field (wire type 2):
 * varint((fieldNumber << 3) | 2) + varint(payload.length) + payload.
 */
export function encodeLengthDelimitedField(fieldNumber, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const tag = (BigInt(fieldNumber) << 3n) | 2n;
  return Buffer.concat([encodeVarint(tag), encodeVarint(buf.length), buf]);
}

/**
 * Builds the exact WhatsApp Sound Sticker protobuf wire payload:
 * Message.field_134 (0xB2 0x08)
 *   -> field_1 (0x0A)
 *     -> Message.field_26 StickerMessage (0xD2 0x01)
 *       -> standard StickerMessage fields + StickerMessage.field_26 AudioMessage (0xD2 0x01)
 */
export function buildSoundStickerWireBytes(stickerMessage, audioMessage) {
  const cleanAudio = proto.Message.AudioMessage.fromObject(audioMessage);
  const audioBytes = proto.Message.AudioMessage.encode(cleanAudio).finish();

  const cleanSticker = proto.Message.StickerMessage.fromObject(stickerMessage);
  const baseStickerBytes = proto.Message.StickerMessage.encode(cleanSticker).finish();

  // Embed AudioMessage at StickerMessage field 26 (tag 0xD2 0x01)
  const extendedStickerBytes = Buffer.concat([
    Buffer.from(baseStickerBytes),
    encodeLengthDelimitedField(26, audioBytes)
  ]);

  // Wrap in inner Message.field_26 (tag 0xD2 0x01)
  const innerMessageBytes = encodeLengthDelimitedField(26, extendedStickerBytes);

  // Wrap in FutureProofMessage-like field_1 (tag 0x0A)
  const wrapperBytes = encodeLengthDelimitedField(1, innerMessageBytes);

  // Wrap in outer Message.field_134 (tag 0xB2 0x08)
  return encodeLengthDelimitedField(134, wrapperBytes);
}

/**
 * Hooks proto.Message.encode once so any message carrying `_rawSoundStickerBytes`
 * emits the exact verified wire bytes, both at top level and inside DeviceSentMessage.
 */
export function installRawMessageEncodeHook() {
  if (encodeHookInstalled) {
    return;
  }

  const originalEncode = proto.Message.encode;
  proto.Message.encode = function encodeWithSoundSticker(message, writer) {
    if (message && message._rawSoundStickerBytes) {
      const raw = Buffer.isBuffer(message._rawSoundStickerBytes)
        ? message._rawSoundStickerBytes
        : Buffer.from(message._rawSoundStickerBytes);
      const targetWriter = writer || originalEncode.call(this, {});
      targetWriter._push(
        (val, buf, pos) => {
          buf.set(val, pos);
        },
        raw.length,
        raw
      );
      return targetWriter;
    }
    return originalEncode.call(this, message, writer);
  };

  encodeHookInstalled = true;
}

/**
 * Uploads the animated WebP sticker and Ogg Opus audio separately via Baileys media upload,
 * constructs the Sound Sticker protobuf wire payload, and relays it to `jid`.
 * Falls back to a standard animated sticker when `oggBuffer` is absent.
 */
export async function sendSoundSticker(sock, jid, webpBuffer, oggBuffer, durationSeconds = 3) {
  if (!sock) {
    throw new Error('WhatsApp socket is not initialized.');
  }

  if (!oggBuffer || oggBuffer.length === 0) {
    const sent = await sock.sendMessage(jid, {
      sticker: webpBuffer,
      isAnimated: true,
      width: 512,
      height: 512
    });
    return {
      messageId: sent?.key?.id || null,
      isSoundSticker: false,
      wireBytesLength: 0
    };
  }

  installRawMessageEncodeHook();

  const seconds = Math.max(1, Math.round(Number(durationSeconds) || 3));

  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia(
      {
        sticker: webpBuffer,
        isAnimated: true,
        width: 512,
        height: 512
      },
      { upload: sock.waUploadToServer }
    ),
    prepareWAMessageMedia(
      {
        audio: oggBuffer,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: false,
        seconds
      },
      { upload: sock.waUploadToServer }
    )
  ]);

  const stickerMessage = stickerMedia?.stickerMessage;
  const audioMessage = audioMedia?.audioMessage;

  if (!stickerMessage || !audioMessage) {
    throw new Error('Failed to prepare sticker or audio media for Sound Sticker upload.');
  }

  stickerMessage.isAnimated = true;
  stickerMessage.mimetype = stickerMessage.mimetype || 'image/webp';
  stickerMessage.stickerSentTs = Date.now();

  audioMessage.mimetype = 'audio/ogg; codecs=opus';
  audioMessage.seconds = seconds;
  delete audioMessage.ptt;

  const rawBytes = buildSoundStickerWireBytes(stickerMessage, audioMessage);

  // Include stickerMessage so Baileys sets <message type="media"> and <enc mediatype="sticker">,
  // while our encode hook emits the exact field_134 -> field_1 -> field_26 Sound Sticker bytes.
  const relayPayload = {
    stickerMessage,
    _rawSoundStickerBytes: rawBytes
  };

  const messageId = await sock.relayMessage(jid, relayPayload, {
    additionalAttributes: {}
  });

  return {
    messageId,
    isSoundSticker: true,
    wireBytesLength: rawBytes.length
  };
}
