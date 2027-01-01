'use strict';

/**
 * utils/carousel.js — Sends swipeable WhatsApp interactive carousel cards via Baileys
 * Safely degrades to null when Baileys socket is unavailable or carousel delivery fails.
 * Compatible with @whiskeysockets/baileys@6.7.9 (uses InteractiveMessage.fromObject directly).
 */

const { fetchBuffer } = require('../../../lib/httpSafe');

const MAX_THUMB_BYTES = 5 * 1024 * 1024;

function loadBaileys() {
  try {
    return require('@whiskeysockets/baileys');
  } catch {
    return null;
  }
}

async function sendSearchCarousel({ sock, chatId, headerText, footerText, items, trackSentMessageId }) {
  if (!sock || typeof sock.relayMessage !== 'function' || !sock.user?.id || !sock.waUploadToServer) {
    return false;
  }
  const baileys = loadBaileys();
  if (
    !baileys ||
    typeof baileys.generateWAMessageFromContent !== 'function' ||
    typeof baileys.prepareWAMessageMedia !== 'function' ||
    !baileys.proto?.Message?.InteractiveMessage
  ) {
    return false;
  }

  const { generateWAMessageFromContent, prepareWAMessageMedia, proto } = baileys;
  const IM = proto.Message.InteractiveMessage;
  const cards = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const num = i + 1;
    let mediaObj = null;

    if (item.imageUrl) {
      try {
        const dl = await fetchBuffer(item.imageUrl, { timeoutMs: 10_000, maxBytes: MAX_THUMB_BYTES });
        if (!dl.contentType.includes('text/html') && dl.buffer.length > 500) {
          mediaObj = await prepareWAMessageMedia(
            { image: dl.buffer },
            { upload: sock.waUploadToServer }
          );
        }
      } catch {
        mediaObj = null;
      }
    }

    const headerPayload = {
      title: `${num}. ${String(item.title || 'Hasil').slice(0, 60)}`,
      hasMediaAttachment: Boolean(mediaObj),
      ...(mediaObj || {}),
    };

    const bodyText = String(item.subtitle || item.title || `Pilihan #${num}`).slice(0, 200);

    cards.push(
      IM.fromObject({
        header: IM.Header.fromObject(headerPayload),
        body: IM.Body.fromObject({ text: bodyText }),
        footer: IM.Footer.fromObject({ text: `Ketik ${num} untuk mengunduh` }),
        nativeFlowMessage: IM.NativeFlowMessage.fromObject({
          buttons: [
            {
              name: 'quick_reply',
              buttonParamsJson: JSON.stringify({
                display_text: `Pilih #${num}`,
                id: String(num),
              }),
            },
          ],
        }),
      })
    );
  }

  if (cards.length === 0) return false;

  const interactiveMessage = IM.fromObject({
    body: IM.Body.fromObject({ text: headerText }),
    footer: IM.Footer.fromObject({ text: footerText || 'Neara Bot · Ketik angka 1–10 untuk memilih' }),
    header: IM.Header.fromObject({ hasMediaAttachment: false }),
    carouselMessage: IM.CarouselMessage.fromObject({ cards }),
  });

  const msg = generateWAMessageFromContent(
    chatId,
    {
      viewOnceMessage: {
        message: {
          messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
          },
          interactiveMessage,
        },
      },
    },
    { userJid: sock.user.id }
  );

  await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
  if (typeof trackSentMessageId === 'function') {
    trackSentMessageId(msg?.key?.id);
  }
  return true;
}

module.exports = { sendSearchCarousel };
