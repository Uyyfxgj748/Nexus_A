const axios  = require('axios');
const path   = require('path');
const fs     = require('fs-extra');
const os     = require('os');
const AdmZip = require('adm-zip');
const { execSync } = require('child_process');
const ffmpeg = require('fluent-ffmpeg');

try {
    ffmpeg.setFfmpegPath(execSync('which ffmpeg', { encoding: 'utf8' }).trim());
} catch {
    try { ffmpeg.setFfmpegPath(require('@ffmpeg-installer/ffmpeg').path); } catch {}
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const PIXIV_HISTORY_DIR = path.join(__dirname, '../data/pixiv_history');
const PIXIV_HISTORY_FILE = path.join(PIXIV_HISTORY_DIR, 'results.json');
const PIXIV_HISTORY_TTL = 12 * 60 * 60 * 1000;
const PIXIV_SEARCH_PAGES = 8;
const PIXIV_GRAPHIC_TAGS = new Set([
    'guro', 'gore', 'grotesque', 'body_horror', 'horror', 'mutilation',
    'dismemberment', 'disembowelment', 'decapitation', 'amputation',
    'snuff', 'vore', 'cannibalism', 'blood', 'blood_splatter', 'r18g',
]);

fs.ensureDirSync(PIXIV_HISTORY_DIR);

let pixivHistory = {};
try {
    pixivHistory = fs.readJsonSync(PIXIV_HISTORY_FILE);
    if (!pixivHistory || typeof pixivHistory !== 'object' || Array.isArray(pixivHistory)) {
        pixivHistory = {};
    }
} catch {
    pixivHistory = {};
}

function guardarHistorialPixiv() {
    try {
        fs.writeJsonSync(PIXIV_HISTORY_FILE, pixivHistory, { spaces: 2 });
    } catch (err) {
        console.error('[Pixiv] No se pudo guardar el historial:', err.message);
    }
}

function claveHistorialPixiv(query, scope = 'search') {
    return `${scope}:${String(query || '').toLowerCase().trim().replace(/\s+/g, ' ')}`;
}

function obtenerHistorialReciente(key) {
    const ahora = Date.now();
    const registro = pixivHistory[key];
    if (!registro) return [];
    const usados = (registro.usados || []).filter(item =>
        ahora - Number(item.usadoEn || 0) < PIXIV_HISTORY_TTL
    );
    if (usados.length !== (registro.usados || []).length) {
        registro.usados = usados;
        guardarHistorialPixiv();
    }
    return usados;
}

function registrarResultadoPixiv(key, item) {
    const usados = obtenerHistorialReciente(key);
    const id = String(item.id);
    const sinDuplicados = usados.filter(entry => String(entry.id) !== id);
    sinDuplicados.push({ id, url: item.url || null, usadoEn: Date.now() });
    pixivHistory[key] = { usados: sinDuplicados.slice(-100) };
    guardarHistorialPixiv();
}

function mezclarPixiv(items) {
    const resultado = [...items];
    for (let i = resultado.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [resultado[i], resultado[j]] = [resultado[j], resultado[i]];
    }
    return resultado;
}

function elegirCandidatosPixiv(items, key) {
    const usados = obtenerHistorialReciente(key);
    const usadosIds = new Set(usados.map(item => String(item.id)));
    const nuevos = items.filter(item => !usadosIds.has(String(item.id)));
    if (nuevos.length) return mezclarPixiv(nuevos);

    const fechas = new Map(usados.map(item => [String(item.id), Number(item.usadoEn || 0)]));
    return mezclarPixiv(items).sort((a, b) =>
        (fechas.get(String(a.id)) || 0) - (fechas.get(String(b.id)) || 0)
    );
}

function obtenerTagsPixiv(item) {
    return (item.tags || [])
        .map(tag => (typeof tag === 'string' ? tag : tag?.name))
        .filter(Boolean)
        .map(tag => String(tag).toLowerCase().replace(/\s+/g, '_'));
}

function esPixivGrafico(item) {
    if (Number(item.x_restrict) === 2) return true;
    const texto = [item.title, ...obtenerTagsPixiv(item)].filter(Boolean)
        .join(' ').toLowerCase();
    return [...PIXIV_GRAPHIC_TAGS].some(tag =>
        new RegExp(`(?:^|[\\s_])${tag.replace('_', '[ _]')}(?:$|[\\s_])`, 'i').test(texto)
    );
}

function tokensBusquedaPixiv(query) {
    return normalizarBusquedaPixiv(query)
        .toLowerCase()
        .replace(/[+_]+/g, ' ')
        .split(/\s+/)
        .filter(token => token.length > 1 && !['girl', 'girls', 'boy', 'boys', 'anime', 'hentai'].includes(token));
}

function puntuarCoincidenciaPixiv(item, query) {
    const tokens = tokensBusquedaPixiv(query);
    if (!tokens.length) return 1;

    const tags = obtenerTagsPixiv(item);
    const textoTags = tags.join(' ');
    const titulo = String(item.title || '').toLowerCase();
    let puntuacion = 0;
    for (const token of tokens) {
        if (tags.includes(token) || textoTags.includes(token)) puntuacion += 10;
        else if (titulo.includes(token)) puntuacion += 4;
    }
    return puntuacion;
}

function filtrarYOrdenarPixiv(items, query, { adulto = false } = {}) {
    const validos = items.filter(item => {
        if (esPixivGrafico(item)) return false;
        if (adulto && Number(item.x_restrict) !== 1) return false;
        return true;
    });
    const puntuados = validos
        .map(item => ({ item, puntuacion: puntuarCoincidenciaPixiv(item, query) }))
        .filter(({ puntuacion }) => puntuacion > 0);
    return puntuados
        .sort((a, b) => b.puntuacion - a.puntuacion)
        .map(({ item }) => item);
}

function consultasAlternativasPixiv(query) {
    const limpio = normalizarBusquedaPixiv(query);
    const alternativas = [limpio];
    const perfiles = {
        boobs: 'large_breasts',
        tetas: 'large_breasts',
        paizuri: 'paizuri',
        neko: 'catgirl',
        nekomimi: 'catgirl',
        hentai: 'hentai 1girl',
        hentaigif: 'hentai 1girl',
        ass: 'ass 1girl',
        pussy: 'pussy 1girl',
        milf: 'milf 1girl',
        ecchi: 'ecchi 1girl',
        ero: 'ero 1girl',
        creampie: 'creampie 1girl',
        trap: 'trap 1girl',
        femdom: 'femdom 1girl',
    };
    const perfil = perfiles[limpio.toLowerCase()];
    if (perfil && !alternativas.includes(perfil)) alternativas.unshift(perfil);
    return alternativas;
}

// ── Estado del cliente Pixiv (singleton) ─────────────────────────────────
let pixivClient  = null;
let tokenExpiraEn = 0;

async function obtenerCliente() {
    const token = process.env.PIXIV_REFRESH_TOKEN;
    if (!token) return null;

    try {
        const PixivApi = require('pixiv-api-client');
        const ahora = Date.now();

        // Reutilizar cliente si el access token sigue vigente (margen de 2 min)
        if (pixivClient && ahora < tokenExpiraEn - 120_000) return pixivClient;

        const cliente = new PixivApi();
        const res = await cliente.refreshAccessToken(token);
        // El access_token expira en 3600s según la API
        const expira = (res?.expires_in || 3600) * 1000;
        tokenExpiraEn = ahora + expira;
        pixivClient = cliente;
        return cliente;
    } catch (err) {
        console.error('[Pixiv] Error autenticando con refresh_token:', err.message);
        return null;
    }
}

// ── Extraer ID de ilustración desde un enlace de Pixiv ───────────────────
function extraerIdPixiv(texto) {
    // Soporta:
    //   https://www.pixiv.net/en/artworks/12345678
    //   https://www.pixiv.net/artworks/12345678
    //   https://pixiv.net/i/12345678
    //   id numérico directo
    const patrones = [
        /pixiv\.net\/(?:en\/)?artworks\/(\d+)/,
        /pixiv\.net\/i\/(\d+)/,
        /illust_id=(\d+)/,
        /^(\d{6,10})$/,
    ];
    for (const re of patrones) {
        const m = texto.match(re);
        if (m) return m[1];
    }
    return null;
}

function esUrl(texto) {
    return texto.startsWith('http://') || texto.startsWith('https://') || /^\d{6,10}$/.test(texto.trim());
}

// ── Descargar imagen como Buffer pasando el Referer de Pixiv ─────────────
async function descargarImagenPixiv(url) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 30_000,
        headers: {
            'User-Agent': UA,
            'Referer': 'https://www.pixiv.net/',
        },
    });
    return Buffer.from(res.data);
}

// ── Fallback: phixiv (sin token, solo por link) ───────────────────────────
async function obtenerInfoPhixiv(illustId) {
    try {
        const res = await axios.get(`https://www.phixiv.net/api/info?id=${illustId}`, {
            timeout: 15_000,
            headers: { 'User-Agent': UA },
        });
        return res.data || null;
    } catch {
        return null;
    }
}

// ── Fallback público de Pixiv (no requiere refresh token) ──────────────────
// Pixiv expone los datos básicos de una obra mediante su endpoint AJAX.
// También permite detectar Ugoira, cuyo contenido no aparece como una imagen
// normal en `urls`.
async function obtenerDetallePixivPublico(illustId) {
    const res = await axios.get(
        `https://www.pixiv.net/ajax/illust/${encodeURIComponent(illustId)}?lang=en`,
        {
            timeout: 20_000,
            headers: {
                'User-Agent': UA,
                'Referer': 'https://www.pixiv.net/',
            },
        }
    );
    if (res.data?.error || !res.data?.body) {
        throw new Error(res.data?.message || 'Pixiv no devolvió información');
    }
    return res.data.body;
}

function normalizarDetallePixivPublico(body, illustId) {
    const rawTags = Array.isArray(body.tags) ? body.tags : (body.tags?.tags || []);
    const tags = rawTags
        .map(tag => typeof tag === 'string'
            ? tag
            : (tag?.tag || tag?.name))
            .filter(Boolean)
            .map(name => ({ name }))
    const esUgoira = Number(body.illustType) === 2;

    return {
        id: body.id || illustId,
        title: body.title || body.illustTitle || 'Ilustración de Pixiv',
        type: esUgoira ? 'ugoira' : (Number(body.illustType) === 1 ? 'manga' : 'illust'),
        user: { name: body.userName || 'Desconocido' },
        tags,
        page_count: Number(body.pageCount) || 1,
        total_view: Number(body.viewCount) || 0,
        total_bookmarks: Number(body.bookmarkCount) || 0,
        x_restrict: Number(body.xRestrict) || 0,
        image_urls: {
            large: body.urls?.regular || body.urls?.small,
            medium: body.urls?.small || body.urls?.thumb,
        },
        meta_single_page: {
            original_image_url: body.urls?.original,
        },
    };
}

// ── Construir caption con info de la ilustración ─────────────────────────
function construirCaption(illust) {
    const titulo  = illust.title || 'Sin título';
    const autor   = illust.user?.name || illust.author || 'Desconocido';
    const tags    = (illust.tags?.slice?.(0, 6) || [])
        .map(t => (typeof t === 'string' ? t : t.name))
        .filter(Boolean)
        .map(t => `#${t}`)
        .join(' ');
    const vistas  = illust.total_view  ? `👁️ ${illust.total_view.toLocaleString()}` : '';
    const likes   = illust.total_bookmarks ? `❤️ ${illust.total_bookmarks.toLocaleString()}` : '';
    const paginas = illust.page_count > 1 ? `📄 ${illust.page_count} páginas` : '';
    const id      = illust.id || '';
    const link    = id ? `🔗 https://www.pixiv.net/artworks/${id}` : '';

    return [
        `🎨 *${titulo}*`,
        `✏️ ${autor}`,
        vistas && likes ? `${vistas}  ${likes}` : (vistas || likes),
        paginas,
        tags,
        link,
    ].filter(Boolean).join('\n');
}

// ════════════════════════════════════════════════════════════════════════════
//  COMANDO PRINCIPAL: #pixiv / #px
// ════════════════════════════════════════════════════════════════════════════
async function cmdPixiv(sock, jid, args) {
    if (!args.length) {
        await sock.sendMessage(jid, {
            text: [
                '🎨 *#pixiv — Pixiv para WhatsApp*',
                '',
                '• *#pixiv <link>*  → descarga la imagen o video Ugoira',
                '• *#pixiv <nombre>* → busca ilustraciones',
                '• *#pixiv video [tag]* → busca y descarga un Ugoira',
                '',
                '_Ejemplos:_',
                '#pixiv https://www.pixiv.net/artworks/12345678',
                '#pixiv hatsune miku',
            ].join('\n'),
        });
        return;
    }

    const entrada = args.join(' ').trim();
    const illustId = extraerIdPixiv(entrada);
    const modoVideo = /^(video|videos|ugoira)$/i.test(args[0] || '');

    if (illustId || esUrl(entrada)) {
        await manejarDescargaPixiv(sock, jid, illustId || entrada);
    } else if (modoVideo) {
        await manejarBusquedaVideoPixiv(sock, jid, args.slice(1).join(' ').trim() || 'video');
    } else {
        await manejarBusquedaPixiv(sock, jid, entrada);
    }
}

// ── Descarga por link / ID ────────────────────────────────────────────────
async function manejarDescargaPixiv(sock, jid, illustId) {
    await sock.sendMessage(jid, { text: `🔍 Obteniendo ilustración *${illustId}*...` });

    const cliente = await obtenerCliente();

    // ── Intento 1: API oficial con token ──────────────────────────────────
    if (cliente) {
        try {
            const detalle = await cliente.illustDetail(illustId);
            const illust  = detalle?.illust;
            if (!illust) throw new Error('Sin datos de ilustración');

            // Verificar acceso
            if (illust.restrict !== 0 && illust.x_restrict > 0) {
                // Contenido adulto — se intenta igual (depende de la cuenta)
            }

            const caption = construirCaption(illust);

            if (illust.type === 'ugoira') {
                const video = await crearVideoUgoira(illustId);
                if (!video) {
                    await sock.sendMessage(jid, {
                        text: '⚠️ Pixiv reconoció esta obra como Ugoira, pero no permitió descargar sus fotogramas. Configura *PIXIV_REFRESH_TOKEN* con acceso a la obra e inténtalo de nuevo.',
                    });
                    return;
                }
                await sock.sendMessage(jid, {
                    video,
                    mimetype: 'video/mp4',
                    caption: `🎞️ ${caption}`,
                });
                return;
            }

            const paginas = illust.page_count || 1;

            if (paginas === 1) {
                // Ilustración de una sola página
                const url = illust.meta_single_page?.original_image_url
                    || illust.image_urls?.large
                    || illust.image_urls?.medium;
                if (!url) throw new Error('Sin URL de imagen');
                const buf = await descargarImagenPixiv(url);
                await sock.sendMessage(jid, { image: buf, caption });
            } else {
                // Ilustración multi-página
                await sock.sendMessage(jid, {
                    text: `📚 Esta ilustración tiene *${paginas} páginas*. Enviándolas en cascada...\n\n${caption}`,
                });
                const pages = illust.meta_pages || [];
                for (let i = 0; i < pages.length; i++) {
                    const url = pages[i].image_urls?.original
                        || pages[i].image_urls?.large
                        || pages[i].image_urls?.medium;
                    if (!url) continue;
                    try {
                        const buf = await descargarImagenPixiv(url);
                        await sock.sendMessage(jid, { image: buf });
                        // Pequeño delay entre páginas para no saturar
                        if (i < pages.length - 1) await new Promise(r => setTimeout(r, 800));
                    } catch (e) {
                        console.error(`[Pixiv] Error descargando página ${i + 1}:`, e.message);
                    }
                }
            }
            return;
        } catch (err) {
            const txt = String(err.message || '').toLowerCase();
            if (txt.includes('not found') || txt.includes('deleted') || txt.includes('404')) {
                await sock.sendMessage(jid, { text: '❌ Esa ilustración no existe o fue eliminada.' });
                return;
            }
            if (txt.includes('auth') || txt.includes('token') || txt.includes('401') || txt.includes('403')) {
                await sock.sendMessage(jid, { text: '⚠️ Error de autenticación con Pixiv. Intenta con otro enlace o contacta al owner.' });
                return;
            }
            // Otro error → intentar fallback con phixiv
            console.error('[Pixiv] Error con API oficial, intentando phixiv fallback:', err.message);
        }
    }

    // ── Fallback público de Pixiv (sin token o si falló la API) ───────────
    try {
        const body = await obtenerDetallePixivPublico(illustId);
        const illust = normalizarDetallePixivPublico(body, illustId);
        const caption = construirCaption(illust);

        if (illust.type === 'ugoira') {
            await sock.sendMessage(jid, { text: '🎞️ Ugoira detectado. Preparando video...' });
            const video = await crearVideoUgoira(illustId);
            if (!video) {
                await sock.sendMessage(jid, {
                    text: '⚠️ Es un Ugoira, pero Pixiv no expone sus fotogramas públicamente. Configura *PIXIV_REFRESH_TOKEN* con acceso a la obra para descargarlo como MP4.',
                });
                return;
            }
            await sock.sendMessage(jid, {
                video,
                mimetype: 'video/mp4',
                caption: `🎞️ ${caption}`,
            });
            return;
        }

        const url = illust.meta_single_page?.original_image_url
            || illust.image_urls?.large
            || illust.image_urls?.medium;
        if (!url) throw new Error('Sin URL pública de imagen');
        const buf = await descargarImagenPixiv(url);
        await sock.sendMessage(jid, { image: buf, caption });
        return;
    } catch (err) {
        console.error('[Pixiv] Error con endpoint público:', err.message);
    }

    // ── Último fallback: phixiv (si vuelve a estar disponible) ────────────
    await sock.sendMessage(jid, { text: '🔄 Usando método alternativo...' });
    try {
        const info = await obtenerInfoPhixiv(illustId);
        if (!info) throw new Error('Sin respuesta de phixiv');

        const urls = info.image_urls || info.images || [];
        if (!urls.length) throw new Error('Sin imágenes en respuesta phixiv');

        const captionFallback = [
            `🎨 *${info.title || 'Ilustración de Pixiv'}*`,
            `✏️ ${info.author_name || info.author || 'Desconocido'}`,
            `🔗 https://www.pixiv.net/artworks/${illustId}`,
        ].join('\n');

        if (urls.length > 1) {
            await sock.sendMessage(jid, {
                text: `📚 ${urls.length} páginas encontradas. Enviándolas en cascada...\n\n${captionFallback}`,
            });
        }
        for (let i = 0; i < urls.length; i++) {
            try {
                const buf = await descargarImagenPixiv(urls[i]);
                await sock.sendMessage(jid, { image: buf });
                if (i < urls.length - 1) await new Promise(r => setTimeout(r, 800));
            } catch (e) {
                console.error(`[Pixiv/phixiv] Error descargando imagen ${i + 1}:`, e.message);
            }
        }
    } catch (err) {
        console.error('[Pixiv/phixiv] Error fallback:', err.message);
        await sock.sendMessage(jid, {
            text: [
                '❌ No se pudo obtener la ilustración.',
                '',
                'Posibles causas:',
                '• La ilustración fue eliminada',
                '• Es contenido privado o solo para miembros',
                '• Error temporal del servicio',
                '',
                `🔗 Intenta verla directamente: https://www.pixiv.net/artworks/${illustId}`,
            ].join('\n'),
        });
    }
}

async function crearVideoUgoira(illustId) {
    let meta = null;

    const cliente = await obtenerCliente();
    if (cliente) {
        try {
            const respuesta = await cliente.ugoiraMetaData(illustId);
            meta = respuesta?.ugoira_metadata || null;
        } catch (err) {
            console.error(`[Pixiv] API oficial no entregó Ugoira ${illustId}:`, err.message);
        }
    }

    // El endpoint público permite descargar Ugoira aunque no haya token.
    if (!meta) {
        try {
            const res = await axios.get(
                `https://www.pixiv.net/ajax/illust/${encodeURIComponent(illustId)}/ugoira_meta?lang=en`,
                {
                    timeout: 20_000,
                    headers: {
                        'User-Agent': UA,
                        'Referer': 'https://www.pixiv.net/',
                    },
                }
            );
            meta = res.data?.body || null;
        } catch (err) {
            console.error(`[Pixiv] Endpoint público no entregó Ugoira ${illustId}:`, err.message);
        }
    }

    const zipUrl = meta?.zip_urls?.medium
        || meta?.zip_urls?.original
        || meta?.originalSrc
        || meta?.src;
    const frames = meta?.frames || [];
    if (!zipUrl || !frames.length) return null;

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-pixiv-ugoira-'));
    try {
        const zipRes = await axios.get(zipUrl, {
            responseType: 'arraybuffer',
            timeout: 60_000,
            maxContentLength: 80 * 1024 * 1024,
            headers: { 'User-Agent': UA, 'Referer': 'https://www.pixiv.net/' }
        });
        new AdmZip(Buffer.from(zipRes.data)).extractAllTo(dir, true);

        const concatPath = path.join(dir, 'frames.txt');
        const outputPath = path.join(dir, `${illustId}.mp4`);
        const lines = [];
        for (const frame of frames) {
            const framePath = path.join(dir, frame.file);
            if (!await fs.pathExists(framePath)) continue;
            const safePath = framePath.replace(/'/g, `'\\''`);
            lines.push(`file '${safePath}'`);
            lines.push(`duration ${Math.max(20, Number(frame.delay) || 100) / 1000}`);
        }
        if (!lines.length) return null;
        lines.push(lines[lines.length - 2]);
        await fs.writeFile(concatPath, `${lines.join('\n')}\n`);

        await new Promise((resolve, reject) => {
            ffmpeg(concatPath)
                .inputOptions(['-f concat', '-safe 0'])
                .videoFilters('scale=trunc(iw/2)*2:trunc(ih/2)*2')
                .outputOptions(['-pix_fmt yuv420p', '-movflags +faststart', '-c:v libx264'])
                .videoCodec('libx264')
                .output(outputPath)
                .on('end', resolve)
                .on('error', reject)
                .run();
        });
        return await fs.readFile(outputPath);
    } finally {
        await fs.remove(dir).catch(() => {});
    }
}

async function buscarVideoPixiv(query) {
    const cliente = await obtenerCliente();
    if (!cliente) return null;
    // Si el usuario escribe solamente `#px video`, conservar "video" como
    // tag de Pixiv en vez de dejar una consulta vacía.
    const limpio = normalizarBusquedaPixiv(query);
    const consulta = limpio || 'video';
    const resultados = limpio
        ? await buscarVariantesPixiv(cliente, limpio, { sort: 'popular_desc' })
        : await buscarResultadosPixiv(cliente, 'video', { sort: 'popular_desc' });
    const candidatos = filtrarYOrdenarPixiv(resultados, consulta)
        .filter(item => item.type === 'ugoira');
    const key = claveHistorialPixiv(consulta, 'video');
    for (const candidato of elegirCandidatosPixiv(candidatos, key)) {
        try {
            const video = await crearVideoUgoira(candidato.id);
            if (video) {
                registrarResultadoPixiv(key, {
                    id: candidato.id,
                    url: `https://www.pixiv.net/artworks/${candidato.id}`,
                });
                return {
                    buffer: video,
                    titulo: candidato.title || 'Animación de Pixiv',
                    autor: candidato.user?.name || 'Desconocido',
                    id: candidato.id,
                };
            }
        } catch (err) {
            console.error(`[Pixiv] Error convirtiendo Ugoira ${candidato.id}:`, err.message);
        }
    }
    return null;
}

async function manejarBusquedaVideoPixiv(sock, jid, query) {
    const cliente = await obtenerCliente();
    if (!cliente) {
        await sock.sendMessage(jid, {
            text: [
                '⚠️ La búsqueda de videos de Pixiv requiere autenticación.',
                '',
                'Configura el secreto *PIXIV_REFRESH_TOKEN* e inténtalo de nuevo.',
            ].join('\n'),
        });
        return;
    }

    await sock.sendMessage(jid, { text: `🎞️ Buscando un Ugoira en Pixiv: *${query}*...` });
    try {
        const resultado = await buscarVideoPixiv(query);
        if (!resultado) {
            await sock.sendMessage(jid, {
                text: `❌ No encontré un video Ugoira para: *${query}*`,
            });
            return;
        }

        const caption = [
            `🎞️ *${resultado.titulo}*`,
            `✏️ ${resultado.autor}`,
            `🔗 https://www.pixiv.net/artworks/${resultado.id}`,
        ].join('\n');
        await sock.sendMessage(jid, {
            video: resultado.buffer,
            mimetype: 'video/mp4',
            caption,
        });
    } catch (err) {
        console.error('[Pixiv] Error buscando video:', err.message);
        await sock.sendMessage(jid, {
            text: '❌ No pude descargar un video de Pixiv. Intenta con otro tag en unos segundos.',
        });
    }
}

function normalizarBusquedaPixiv(query) {
    return String(query || '')
        .replace(/\bvideo\b/gi, ' ')
        .replace(/[+_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

async function buscarResultadosPixiv(cliente, query, options = {}) {
    const resultados = [];
    const objetivos = options.searchTargets || [
        'exact_match_for_tags',
        options.search_target || 'partial_match_for_tags',
    ];
    let ultimoError = null;

    for (const searchTarget of [...new Set(objetivos)]) {
        try {
            const parametros = { ...options, search_target: searchTarget };
            delete parametros.searchTargets;
            let pagina = await cliente.searchIllust(query, parametros);
            for (let paginaN = 0; paginaN < PIXIV_SEARCH_PAGES && pagina; paginaN++) {
                resultados.push(...(pagina.illusts || []));
                if (!pagina.next_url) break;
                pagina = await cliente.requestUrl(pagina.next_url);
            }
        } catch (err) {
            ultimoError = err;
            console.error(`[Pixiv] Error buscando "${query}" (${searchTarget}):`, err.message);
        }
    }
    if (!resultados.length && ultimoError) throw ultimoError;
    return [...new Map(resultados.map(item => [String(item.id), item])).values()];
}

async function buscarVariantesPixiv(cliente, query, options = {}) {
    const resultados = [];
    for (const consulta of consultasAlternativasPixiv(query)) {
        resultados.push(...await buscarResultadosPixiv(cliente, consulta, {
            ...options,
            searchTargets: ['exact_match_for_tags', 'partial_match_for_tags'],
        }));
    }
    return [...new Map(resultados.map(item => [String(item.id), item])).values()];
}

async function buscarImagenPixiv(query) {
    const cliente = await obtenerCliente();
    if (!cliente) return null;
    const limpio = normalizarBusquedaPixiv(query);
    const resultados = await buscarVariantesPixiv(cliente, limpio, {
        sort: 'popular_desc',
    });
    const candidatos = filtrarYOrdenarPixiv(resultados, limpio, { adulto: true }).filter(item =>
        item.type !== 'ugoira' &&
        (item.image_urls?.large || item.image_urls?.medium || item.meta_single_page?.original_image_url)
    );
    if (!candidatos.length) return null;

    const key = claveHistorialPixiv(limpio, 'image');
    for (const candidato of elegirCandidatosPixiv(candidatos, key)) {
        const url = candidato.image_urls?.large ||
            candidato.image_urls?.medium ||
            candidato.meta_single_page?.original_image_url;
        try {
            const buffer = await descargarImagenPixiv(url);
            registrarResultadoPixiv(key, { id: candidato.id, url });
            return buffer;
        } catch (err) {
            console.error(`[Pixiv] Error descargando ilustración ${candidato.id}:`, err.message);
        }
    }
    return null;
}

// ── Búsqueda por nombre ───────────────────────────────────────────────────
async function manejarBusquedaPixiv(sock, jid, query) {
    const cliente = await obtenerCliente();

    if (!cliente) {
        await sock.sendMessage(jid, {
            text: [
                '⚠️ La búsqueda por nombre requiere autenticación con Pixiv.',
                '',
                'Si eres el owner, configura el secreto *PIXIV_REFRESH_TOKEN*.',
                'Si tienes un link directo úsalo: *#pixiv https://www.pixiv.net/artworks/ID*',
            ].join('\n'),
        });
        return;
    }

    await sock.sendMessage(jid, { text: `🔍 Buscando en Pixiv: *${query}*...` });

    try {
        const resultados = await buscarVariantesPixiv(cliente, query, {
            sort: 'popular_desc',
        });

        const ilustraciones = filtrarYOrdenarPixiv(resultados, query)
            .filter(i => i.type === 'illust' || i.type === 'manga');

        if (!ilustraciones.length) {
            await sock.sendMessage(jid, { text: `❌ No encontré ilustraciones para: *${query}*` });
            return;
        }

        const top = elegirCandidatosPixiv(
            ilustraciones,
            claveHistorialPixiv(query, 'search')
        ).slice(0, 6);

        const lista = top.map((il, i) => {
            const tags = (il.tags || [])
                .slice(0, 3)
                .map(t => (typeof t === 'string' ? t : t.name))
                .filter(Boolean)
                .join(', ');
            return [
                `*${i + 1}. ${il.title}*`,
                `   ✏️ ${il.user?.name || 'Desconocido'}`,
                `   ❤️ ${(il.total_bookmarks || 0).toLocaleString()}  📄 ${il.page_count || 1} pág.`,
                tags ? `   🏷️ ${tags}` : '',
                `   🔗 #pixiv ${il.id}`,
            ].filter(Boolean).join('\n');
        }).join('\n\n');

        await sock.sendMessage(jid, {
            text: [
                `🎨 *Resultados de Pixiv para: ${query}*`,
                `_(${ilustraciones.length} encontradas, mostrando top ${top.length})_`,
                '',
                lista,
                '',
                '_Usa *#pixiv <ID o link>* para descargar una ilustración específica._',
            ].join('\n'),
        });

        // Enviar thumbnail de la primera ilustración como preview
        try {
            const primera = top[0];
            const thumbUrl = primera.image_urls?.medium || primera.image_urls?.square_medium;
            if (thumbUrl) {
                const buf = await descargarImagenPixiv(thumbUrl);
                await sock.sendMessage(jid, {
                    image: buf,
                    caption: `🎨 Preview: *${primera.title}* por ${primera.user?.name || 'Desconocido'}\n👆 Usa #pixiv ${primera.id} para descargar en alta calidad`,
                });
                registrarResultadoPixiv(
                    claveHistorialPixiv(query, 'search'),
                    { id: primera.id, url: thumbUrl }
                );
            }
        } catch { /* preview opcional, no es crítico */ }

    } catch (err) {
        console.error('[Pixiv] Error en búsqueda:', err.message);
        await sock.sendMessage(jid, {
            text: '❌ Error al buscar en Pixiv. Intenta de nuevo en unos segundos.',
        });
    }
}

module.exports = {
    cmdPixiv,
    obtenerCliente,
    descargarImagenPixiv,
    buscarImagenPixiv,
    buscarVideoPixiv,
};
