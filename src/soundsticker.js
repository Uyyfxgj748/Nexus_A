const fs = require('fs-extra');
const os = require('os');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('./plataforma').ffmpegPath();
const {
    generateWAMessage,
    prepareWAMessageMedia,
    proto,
    normalizeMessageContent,
} = require('@whiskeysockets/baileys');
const {
    getBuffer,
    imagenAWebpFull,
    videoAWebpAnimado,
    inyectarExif,
} = require('./sticker');

ffmpeg.setFfmpegPath(ffmpegPath);

const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const MAX_AUDIO_BYTES = 950 * 1024;
const MAX_STATIC_AUDIO_SECONDS = 10;
const MAX_VIDEO_AUDIO_SECONDS = 40; // Duración experimental; WhatsApp documenta un máximo de 10 s para animaciones.

// Sound stickers are currently a new, undocumented WhatsApp wire format.
// Baileys' protobuf schema does not yet include Message field 134 or the
// nested StickerMessage fields 24/26. Keep the attachment in a WeakMap so
// ordinary messages and ordinary stickers continue through Baileys unchanged.
const soundStickerAudioByMessage = new WeakMap();
const originalMessageEncode = proto.Message.encode;

function makeWireWriter() {
    return originalMessageEncode.call(proto.Message, {});
}

function encodeSoundStickerMessage(message, audioMessage, writer) {
    const stickerWriter = proto.Message.StickerMessage.encode(message.stickerMessage);
    const encodedAudio = proto.Message.AudioMessage.encode(audioMessage).finish();

    // StickerMessage field 24 is currently a zero-valued varint. Field 26
    // carries a regular AudioMessage (Opus in Ogg) alongside the sticker.
    stickerWriter
        .uint32((24 << 3) | 0)
        .uint32(0)
        .uint32((26 << 3) | 2)
        .bytes(encodedAudio);
    const stickerBytes = stickerWriter.finish();

    // Message field 26 is the normal sticker. Field 134 wraps a Message in
    // field 1; WhatsApp's sound-sticker client reads the sticker from there.
    const nestedMessageWriter = makeWireWriter();
    nestedMessageWriter.uint32((26 << 3) | 2).bytes(stickerBytes);

    const wrapperWriter = makeWireWriter();
    wrapperWriter.uint32((1 << 3) | 2).bytes(nestedMessageWriter.finish());
    const wrapperBytes = wrapperWriter.finish();

    // Preserve other regular Message fields, but replace the top-level
    // stickerMessage with the new sound-sticker wrapper.
    const withoutTopLevelSticker = { ...message, stickerMessage: undefined };
    const output = originalMessageEncode.call(proto.Message, withoutTopLevelSticker, writer);
    output.uint32((134 << 3) | 2).bytes(wrapperBytes);
    return output;
}

proto.Message.encode = function encodeWithSoundSticker(message, writer) {
    const audioMessage = message && typeof message === 'object'
        ? soundStickerAudioByMessage.get(message.stickerMessage)
        : null;
    if (audioMessage && message.stickerMessage) {
console.log('[SoundSticker] audio incluido');
        return encodeSoundStickerMessage(message, audioMessage, writer);
    }
    return originalMessageEncode.call(this, message, writer);
};

function obtenerContenido(message) {
    return normalizeMessageContent(message) || message || {};
}

function obtenerContextInfo(message) {
    return message?.extendedTextMessage?.contextInfo
        || message?.imageMessage?.contextInfo
        || message?.videoMessage?.contextInfo
        || message?.stickerMessage?.contextInfo
        || message?.documentMessage?.contextInfo
        || {};
}

async function transcodificarAudioOpus(inputBuffer, maxSeconds, prefix) {
    if (!inputBuffer?.length) throw new Error('El audio está vacío.');
    if (inputBuffer.length > MAX_INPUT_BYTES) throw new Error('El archivo supera el límite de 64 MB.');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    const inputPath = path.join(dir, 'input.bin');
    const outputPath = path.join(dir, 'audio.ogg');
    try {
        await fs.writeFile(inputPath, inputBuffer);
        await new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .outputOptions([
                    '-map 0:a:0',
                    '-vn', '-map_metadata -1', '-af aresample=48000,asetpts=N/SR/TB',
                    '-t', String(maxSeconds),
                    '-acodec libopus',
                    '-application voip',
                    '-b:a 48k',
                    '-ac 1',
                    '-ar 48000',
                    '-vbr on',
                    '-f ogg',
                ])
                .on('end', resolve)
                .on('error', reject)
                .save(outputPath);
        });

        const output = await fs.readFile(outputPath);
        if (!output.length) throw new Error('No se pudo extraer audio.');
        if (output.length > MAX_AUDIO_BYTES) {
            throw new Error('El audio convertido supera el límite admitido por WhatsApp.');
        }
        return output;
    } finally {
        await fs.remove(dir).catch(() => {});
    }
}

async function crearAudioSticker(sock, buffer) {
    const preparado = await prepareWAMessageMedia({
        audio: buffer,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: false,
    }, {
        upload: sock.waUploadToServer,
    });
    if (!preparado?.audioMessage) throw new Error('Baileys no preparó el audio.');
    return preparado.audioMessage;
}

async function enviarStickerConAudio(sock, jid, stickerBuffer, audioBuffer, pushName) {
    const stickerFinal = await inyectarExif(stickerBuffer, pushName);
    const audioMessage = await crearAudioSticker(sock, audioBuffer);
    const userJid = sock.user?.id;
    if (!userJid) throw new Error('No pude obtener la cuenta conectada del bot.');

    const generado = await generateWAMessage(jid, { sticker: stickerFinal }, {
        userJid,
        upload: sock.waUploadToServer,
    });
    soundStickerAudioByMessage.set(generado.message.stickerMessage, audioMessage);

    // Use Baileys' relay path so the modified protobuf is encrypted and sent
    // with its normal sticker media type instead of an audio message.
    await sock.relayMessage(jid, generado.message, {
        messageId: generado.key.id,
    });
    if (sock.ev?.emit) {
        process.nextTick(() => sock.ev.emit('messages.upsert', {
            messages: [generado],
            type: 'append',
        }));
    }
}

async function cmdStickerAudio(sock, jid, msg, pushName) {
    try {
        const current = obtenerContenido(msg.message);
        const contextInfo = obtenerContextInfo(current);
        const quoted = obtenerContenido(contextInfo.quotedMessage);

        const videoSource = current.videoMessage || quoted.videoMessage;
        const imageSource = current.imageMessage || quoted.imageMessage;
        const stickerSource = current.stickerMessage || quoted.stickerMessage;
        const audioSource = current.audioMessage || quoted.audioMessage;

        if (!videoSource && !imageSource && !stickerSource) {
            await sock.sendMessage(jid, {
                text: [
                    '❌ Necesito una imagen, sticker o video.',
                    '',
                    '• Responde a un video con audio (hasta 40 s) con *#stikeraudio*.',
                    '• Para una imagen: responde a un audio (hasta 10 s) adjuntándola con *#stikeraudio*.',
                ].join('\n'),
            });
            return;
        }

        let stickerBuffer;
        let sourceVideoBuffer = null;
        if (videoSource) {
            sourceVideoBuffer = await getBuffer(videoSource, 'video');
            if (sourceVideoBuffer.length > MAX_INPUT_BYTES) {
                throw new Error('El video supera el límite de 64 MB.');
            }
            stickerBuffer = await videoAWebpAnimado(
                sourceVideoBuffer,
                'mp4',
                MAX_VIDEO_AUDIO_SECONDS,
            );
        } else if (stickerSource) {
            stickerBuffer = await getBuffer(stickerSource, 'sticker');
        } else {
            const imageBuffer = await getBuffer(imageSource, 'image');
            if (imageBuffer.length > MAX_INPUT_BYTES) {
                throw new Error('La imagen supera el límite de 64 MB.');
            }
            stickerBuffer = await imagenAWebpFull(imageBuffer);
        }

        let audioBuffer;
        if (audioSource) {
            const rawAudio = await getBuffer(audioSource, 'audio');
            audioBuffer = await transcodificarAudioOpus(
                rawAudio,
                videoSource ? MAX_VIDEO_AUDIO_SECONDS : MAX_STATIC_AUDIO_SECONDS,
                'nexus-sound-sticker-audio-',
            );
        } else if (sourceVideoBuffer) {
            audioBuffer = await transcodificarAudioOpus(
                sourceVideoBuffer,
                MAX_VIDEO_AUDIO_SECONDS,
                'nexus-sound-sticker-video-',
            );
        } else {
            await sock.sendMessage(jid, {
                text: '❌ No encontré un audio para añadir. Responde a un audio con una imagen y *#stikeraudio*, o usa un video que ya tenga sonido.',
            });
            return;
        }

        await enviarStickerConAudio(sock, jid, stickerBuffer, audioBuffer, pushName);
    } catch (err) {
        console.error('[SoundSticker] Error creando sticker con sonido:', err.message);
        const detalle = /no audio|audio stream|matches no streams|does not contain any stream/i.test(err.message)
            ? 'El video no tiene una pista de audio.'
            : err.message;
        await sock.sendMessage(jid, {
            text: `❌ No pude crear el sticker con sonido. ${detalle || 'Intenta con otro archivo.'}`,
        });
    }
}

module.exports = {
    cmdStickerAudio,
    enviarStickerConAudio,
    encodeSoundStickerMessage,
    transcodificarAudioOpus,
};
