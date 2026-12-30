const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
let sharp = null; try { sharp = require('sharp'); } catch { console.log('[Sticker] sharp no disponible, usando ffmpeg'); }
const axios = require('axios');
const { Exif } = require('wa-sticker-formatter');
const { videoAWebpAnimado, MAX_ANIMATED_STICKER_BYTES } = require('./sticker-video');

const CANAL_NEXUS = 'https://whatsapp.com/channel/0029Vb7MdipBqbrEwYtefB21';

// ── Caché de resultados de búsqueda (punto 9) ─────────────────────────────
const _searchCache = new Map();
const CACHE_TTL = 3 * 60 * 1000; // 3 minutos

function cacheGet(key) {
    const entry = _searchCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts > CACHE_TTL) { _searchCache.delete(key); return null; }
    return entry.val;
}
function cacheSet(key, val) {
    if (_searchCache.size > 200) {
        const oldest = _searchCache.keys().next().value;
        _searchCache.delete(oldest);
    }
    _searchCache.set(key, { val, ts: Date.now() });
}

// ── Retry genérico ────────────────────────────────────────────────────────
async function conReintentos(fn, intentos = 3, delayMs = 800) {
    let ultimoErr;
    for (let i = 0; i < intentos; i++) {
        try { return await fn(); } catch (e) {
            ultimoErr = e;
            if (esRateLimitError(e)) throw e;
            if (i < intentos - 1) await new Promise(r => setTimeout(r, delayMs * (i + 1)));
        }
    }
    throw ultimoErr;
}

// ══════════════════════════════════════════
//  AÑADIR METADATA EXIF AL WEBP
// ══════════════════════════════════════════
async function inyectarExif(webpBuffer, pushName) {
    try {
        // WhatsApp muestra pack y autor como bloques de texto separados.
        // Mantenerlos breves y sin sangrías evita que la metadata se desordene
        // en la vista de información del sticker.
        const usuarioTxt = String(pushName || 'Anónimo')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 24);

        const ahora  = new Date();
        const fecha  = ahora.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const hora   = ahora.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

        const pack = `┆ 🌸 NEXUS 影
┆ ↳ 幽玄 BOT

┆ 👹 Info:
┆ ↳ discord.gg/Tr8rwd6jR • 👑 NEXUS`;

        const author = `┆ 👑 Usuario:
┆ ↳ @${usuarioTxt}

┆ 🎋 ${fecha} · ${hora} • 🗾 Alejx`;

        const exif = new Exif({
            pack,
            author,
        });
        const stickerWithExif = await exif.add(webpBuffer);
        if (
            webpBuffer.length <= MAX_ANIMATED_STICKER_BYTES &&
            stickerWithExif.length > MAX_ANIMATED_STICKER_BYTES
        ) {
            console.warn('[Sticker] Omití EXIF para conservar el límite de 500 KB.');
            return webpBuffer;
        }
        return stickerWithExif;
    } catch (e) {
        console.error('Fallo EXIF sticker:', e.message);
        return webpBuffer;
    }
}

// ══════════════════════════════════════════
//  CONVERSIÓN DE IMAGEN A WEBP (cuadrado 512×512 — para #ss)
// ══════════════════════════════════════════
async function imagenAWebp(buffer) {
    if (sharp) {
        try {
            const meta = await sharp(buffer).metadata();
            const w = meta.width || 1, h = meta.height || 1;
            const ratio = Math.max(w, h) / Math.min(w, h);
            if (ratio > 2.2) return await sharp(buffer).resize(512, 512, { fit: 'contain', background: { r:0,g:0,b:0,alpha:0 } }).webp({ quality: 75 }).toBuffer();
            return await sharp(buffer).resize(512, 512, { fit: 'cover', position: 'centre' }).webp({ quality: 75 }).toBuffer();
        } catch {}
    }
    const { execFile } = require('child_process');
    const { promisify } = require('util');
    const fs = require('fs'), path = require('path'), os = require('os');
    const exec = promisify(execFile);
    const tmpIn = path.join(os.tmpdir(), 'st_' + Date.now());
    const tmpOut = path.join(os.tmpdir(), 'st_' + Date.now() + '.webp');
    fs.writeFileSync(tmpIn, buffer);
    try {
        await exec('ffmpeg', ['-i', tmpIn, '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512', '-c:v', 'libwebp', '-quality', '70', '-y', tmpOut], { timeout: 12000 });
        const result = fs.readFileSync(tmpOut);
        fs.unlinkSync(tmpIn); fs.unlinkSync(tmpOut);
        return result;
    } catch (e) { try { fs.unlinkSync(tmpIn); } catch {} try { fs.unlinkSync(tmpOut); } catch {} throw e; }
}

// ══════════════════════════════════════════
//  CONVERSIÓN DE IMAGEN A WEBP (tamaño completo — para #s)
//  Respeta las proporciones originales sin recortar ni añadir bordes.
//  El lado más largo queda en 512 px.
// ══════════════════════════════════════════
async function imagenAWebpFull(buffer) {
    if (sharp) {
        try { return await sharp(buffer).resize(512, 512, { fit: 'inside', withoutEnlargement: false }).webp({ quality: 75 }).toBuffer(); } catch {}
    }
    const { execFile } = require('child_process');
    const { promisify } = require('util');
    const fs = require('fs'), path = require('path'), os = require('os');
    const exec = promisify(execFile);
    const tmpIn = path.join(os.tmpdir(), 'st_' + Date.now());
    const tmpOut = path.join(os.tmpdir(), 'st_' + Date.now() + '.webp');
    fs.writeFileSync(tmpIn, buffer);
    try {
        await exec('ffmpeg', ['-i', tmpIn, '-vf', 'scale=512:512:force_original_aspect_ratio=decrease', '-c:v', 'libwebp', '-quality', '70', '-y', tmpOut], { timeout: 12000 });
        const result = fs.readFileSync(tmpOut);
        fs.unlinkSync(tmpIn); fs.unlinkSync(tmpOut);
        return result;
    } catch (e) { try { fs.unlinkSync(tmpIn); } catch {} try { fs.unlinkSync(tmpOut); } catch {} throw e; }
}

// ══════════════════════════════════════════
//  DESCARGAR CONTENIDO DE MENSAJE
// ══════════════════════════════════════════
async function getBuffer(msgContent, type) {
    if (!msgContent) throw new Error('Mensaje vacío');
    const stream = await downloadContentFromMessage(msgContent, type);
    let buffer = Buffer.from([]);
    for await (const chunk of stream) {
        buffer = Buffer.concat([buffer, chunk]);
    }
    return buffer;
}

function esRateLimitError(err) {
    const txt = String(err?.message || err?.response?.data || err?.stderr || err?.stdout || '').toLowerCase();
    return txt.includes('rate-overlimit') || txt.includes('429') || txt.includes('too many requests') || txt.includes('overlimit');
}

// ══════════════════════════════════════════
//  CREAR STICKER
// ══════════════════════════════════════════
async function cmdSticker(sock, jid, msg, pushName) {
    try {
        const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;

        let buffer = null;
        let esVideo = false;

        if (msg.message?.imageMessage) {
            buffer = await getBuffer(msg.message.imageMessage, 'image');
            esVideo = false;
        } else if (msg.message?.videoMessage) {
            buffer = await getBuffer(msg.message.videoMessage, 'video');
            esVideo = true;
        } else if (quoted?.imageMessage) {
            buffer = await getBuffer(quoted.imageMessage, 'image');
            esVideo = false;
        } else if (quoted?.videoMessage) {
            buffer = await getBuffer(quoted.videoMessage, 'video');
            esVideo = true;
        } else if (quoted?.stickerMessage) {
            buffer = await getBuffer(quoted.stickerMessage, 'sticker');
            esVideo = false;
        }

        if (!buffer) {
            await sock.sendMessage(jid, {
                text: '❌ Envía o responde a una *imagen* o *video* para crear el sticker.\n\n📌 Modos:\n• Envía imagen + *#sticker*\n• Responde a imagen/video con *#sticker*'
            });
            return;
        }

        let stickerBuffer;
        if (esVideo) {
            stickerBuffer = await videoAWebpAnimado(buffer, 'mp4');
        } else {
            stickerBuffer = await imagenAWebpFull(buffer);
        }

        const finalBuf = await inyectarExif(stickerBuffer, pushName);
        await sock.sendMessage(jid, { sticker: finalBuf });

    } catch (e) {
        console.error('Error creando sticker:', e.message);
        const aviso = esRateLimitError(e)
            ? '⚠️ El servicio de stickers está saturado ahora mismo. Intenta de nuevo en un momento.'
            : '❌ Error al crear el sticker. Intenta con otra imagen.';
        await sock.sendMessage(jid, { text: aviso });
    }
}

// ══════════════════════════════════════════
//  MAPAS para #again y #ss
//  ssMap: messageId → { query, tipo }
//  lastSearch: jid → { query, tipo }   (fallback para #again sin reply exacto)
// ══════════════════════════════════════════
const ssMap = new Map();
const lastSearch = new Map(); // por grupo jid
// ══════════════════════════════════════════
//  SISTEMA 1: Giphy + Tenor (en paralelo)
// ══════════════════════════════════════════
//  BUSCAR CON KLIPY (reemplazo de Giphy/Tenor)
// ══════════════════════════════════════════
const KLIPY_KEY = 'OvGjt0dWZF6A13Nw9Ghe94S5EWAvnyLT7Y7Tfb5ecE2SNztHvlSgBAQdc3Hc7v0p';
async function buscarSistema1(query, buscarAnimado) {
    const candidatos = [];
    const tipo = buscarAnimado ? 'gifs' : 'stickers';
    try {
        const url = `https://api.klipy.com/api/v1/${KLIPY_KEY}/${tipo}/search?q=${encodeURIComponent(query)}&per_page=30&content_filter=medium`;
        const res = await axios.get(url, { timeout: 12000 });
        const items = res.data?.data?.data || res.data?.data || [];
        console.log('[Klipy] items encontrados:', items.length);
        for (const item of items) {
            const media = item.file?.hd?.gif?.url || item.file?.md?.gif?.url || item.file?.sm?.gif?.url;
            if (media) candidatos.push(media);
        }
        console.log('[Klipy] urls validas:', candidatos.length);
    } catch (e) {
        console.error('[Klipy] Error:', e.message);
    }
    return candidatos;
}

async function buscarSistema2(query, buscarAnimado) {
    // Fallback simple con nekos.best para anime
    const candidatos = [];
    if (!buscarAnimado) return candidatos;
    const terminos = ['hug','kiss','pat','slap','dance','cry','laugh','wave','blush','bite','cuddle','happy','smile','wink'];
    const match = terminos.find(t => query.toLowerCase().includes(t));
    if (match) {
        try {
            const res = await axios.get(`https://nekos.best/api/v2/${match}`, { timeout: 8000 });
            const u = res.data?.results?.[0]?.url;
            if (u) candidatos.push(u);
        } catch {}
    }
    return candidatos;
}
// ══════════════════════════════════════════
//  BUSCAR URL: lanza ambos sistemas en paralelo + caché
// ══════════════════════════════════════════
async function buscarGifUrl(query, buscarAnimado) {
    const cacheKey = `${buscarAnimado ? 'A' : 'F'}:${query.toLowerCase()}`;
    const cached = cacheGet(cacheKey);
    if (cached && cached.length) {
        return cached[Math.floor(Math.random() * cached.length)];
    }

    const [lista1, lista2] = await Promise.all([
        buscarSistema1(query, buscarAnimado),
        buscarSistema2(query, buscarAnimado),
    ]);

    const candidatos = [...lista1, ...lista2];
    if (candidatos.length) cacheSet(cacheKey, candidatos);
    if (!candidatos.length) return null;
    return candidatos[Math.floor(Math.random() * candidatos.length)];
}

// ══════════════════════════════════════════
//  ENVIAR UN STICKER A PARTIR DE URL (con reintentos)
// ══════════════════════════════════════════
async function enviarStickerDesdeUrl(sock, jid, gifUrl, buscarAnimado) {
    return conReintentos(async () => {
        const gifRes = await axios.get(gifUrl, { responseType: 'arraybuffer', timeout: 30000 });
        const buffer = Buffer.from(gifRes.data);
        if (buffer.length < 500) throw new Error('Buffer de imagen vacío o inválido');
        const contentType = gifRes.headers['content-type'] || '';
        const esGif = gifUrl.toLowerCase().includes('.gif') || contentType.includes('gif');

        if (buscarAnimado && esGif) {
            return await videoAWebpAnimado(buffer, 'gif');
        } else {
            return await imagenAWebp(buffer);
        }
    }, 2, 600);
}

// ══════════════════════════════════════════
//  BUSCAR STICKER (con tipo: foto | animado)
//  Soporta cantidad: #ss A3 gato | #ss F2 cat | #ss 5 anime
// ══════════════════════════════════════════
async function cmdStickerSearch(sock, jid, args, repliedMsgId = null) {
    let query, tipo;
    let cantidad = 1;

    // Modo #again: recuperar búsqueda anterior
    if (repliedMsgId) {
        const prev = ssMap.get(repliedMsgId) || lastSearch.get(jid);
        if (!prev) {
            await sock.sendMessage(jid, { text: '❌ No encontré una búsqueda previa. Usa *#ss [búsqueda]* primero.' });
            return;
        }
        query = prev.query;
        tipo = prev.tipo;
        cantidad = 1;
    } else {
        // Parsear prefijo de tipo y cantidad: A3, F2, E1, etc.
        const primero = (args[0] || '').toUpperCase();
        const matchTipoCant = primero.match(/^([AFE])(\d+)?$/);
        const matchSoloCant = primero.match(/^(\d+)$/);

        if (matchTipoCant) {
            const t = matchTipoCant[1];
            tipo = t === 'F' ? 'foto' : 'animado';
            cantidad = Math.min(parseInt(matchTipoCant[2] || '1'), 5);
            query = args.slice(1).join(' ');
        } else if (matchSoloCant) {
            tipo = 'animado';
            cantidad = Math.min(parseInt(matchSoloCant[1]), 5);
            query = args.slice(1).join(' ');
        } else {
            // Compatibilidad con formato antiguo: primer arg puede ser 'foto'/'animado'
            const primeroLC = (args[0] || '').toLowerCase();
            if (primeroLC === 'foto' || primeroLC === 'animado') {
                tipo = primeroLC;
                query = args.slice(1).join(' ');
            } else {
                tipo = 'animado';
                query = args.join(' ');
            }
        }

        if (!query) {
            await sock.sendMessage(jid, {
                text: '❌ Uso:\n' +
                    '• *#ss [búsqueda]* — 1 sticker animado\n' +
                    '• *#ss A[n] [búsqueda]* — n stickers animados (máx 5)\n' +
                    '• *#ss F[n] [búsqueda]* — n stickers estáticos (máx 5)\n' +
                    '• *#ss foto [búsqueda]* — Sticker estático\n\n' +
                    'Ejemplo: *#ss A3 gato* · *#ss F2 anime* · *#ss 5 perro*\n\n' +
''
            });
            return;
        }
    }

    const buscarAnimado = tipo !== 'foto';
    const tipoLabel = buscarAnimado ? 'animado' : 'estático';
    // Silenciado

    // Guardar búsqueda como última (para #again sin reply exacto)
    lastSearch.set(jid, { query, tipo });

    let enviados = 0;
    for (let i = 0; i < cantidad; i++) {
        try {
            const gifUrl = await buscarGifUrl(query, buscarAnimado);
            if (!gifUrl) {
                if (i === 0) await sock.sendMessage(jid, { text: `❌ No encontré stickers para: *${query}*` });
                break;
            }
            const stickerBuffer = await enviarStickerDesdeUrl(sock, jid, gifUrl, buscarAnimado);
            const finalBuf = await inyectarExif(stickerBuffer, query);
            const sentMsg = await sock.sendMessage(jid, { 
                sticker: finalBuf,
                mimetype: 'image/webp'
            });

            // Guardar en ssMap por ID del mensaje enviado
            if (sentMsg?.key?.id) {
                ssMap.set(sentMsg.key.id, { query, tipo });
                if (ssMap.size > 300) {
                    const first = ssMap.keys().next().value;
                    ssMap.delete(first);
                }
            }
            enviados++;
        } catch (e) {
            console.error('Error convirtiendo sticker:', e.message);
            const aviso = esRateLimitError(e)
                ? '⚠️ El buscador de stickers está limitado por ahora. Prueba otra vez en unos minutos.'
                : '❌ No pude convertir el sticker. Intenta con otra búsqueda.';
            if (i === 0) await sock.sendMessage(jid, { text: aviso });
            break;
        }
    }

    // Mensaje de again eliminado
}

module.exports = { cmdSticker, cmdStickerSearch, ssMap, lastSearch, videoAWebpAnimado, imagenAWebpFull, inyectarExif, getBuffer };
