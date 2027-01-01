const axios  = require('axios');
const http   = require('http');
const { tipoImagen } = require('./imagenValida');
const https  = require('https');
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
const PIXIV_SEARCH_PAGES = 4;          // páginas de 30 obras por tipo de búsqueda (se piden en paralelo)
const PIXIV_CONCURRENCIA = 6;          // peticiones simultáneas máximas a la API de Pixiv
const PIXIV_CACHE_TTL = 10 * 60 * 1000;
const PIXIV_CACHE_MAX = 40;

// Un solo cliente HTTP con conexiones persistentes: las descargas de i.pximg.net
// dejan de repetir el saludo TLS en cada imagen.
const PIXIV_HTTP = axios.create({
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 16 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 16 }),
});
const PIXIV_GRAPHIC_TAGS = new Set([
    'guro', 'gore', 'grotesque', 'body_horror', 'horror', 'mutilation',
    'dismemberment', 'disembowelment', 'decapitation', 'amputation',
    'snuff', 'vore', 'cannibalism', 'blood', 'blood_splatter', 'r18g',
    'グロ', 'リョナ', '猟奇', '欠損', '内臓', '流血',
]);

// Límite fijo: no se busca ni se envía contenido +18 de personajes con apariencia de menores.
// (Solo aplica a obras R-18; las generales no se tocan.)
const PIXIV_MENORES_TAGS = new Set([
    'loli', 'lolicon', 'shota', 'shotacon', 'toddler', 'underage',
    'ロリ', 'ロリコン', 'ショタ', 'ショタコン', '幼女', '幼児',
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

let _guardadoPendiente = null;
function _escribirHistorialSync() {
    try {
        fs.writeJsonSync(PIXIV_HISTORY_FILE, pixivHistory, { spaces: 2 });
    } catch (err) {
        console.error('[Pixiv] No se pudo guardar el historial:', err.message);
    }
}
function guardarHistorialPixiv() {
    if (_guardadoPendiente) return;
    _guardadoPendiente = setTimeout(() => {
        _guardadoPendiente = null;
        fs.writeJson(PIXIV_HISTORY_FILE, pixivHistory, { spaces: 2 })
            .catch(err => console.error('[Pixiv] No se pudo guardar el historial:', err.message));
    }, 800);
    if (_guardadoPendiente.unref) _guardadoPendiente.unref();
}
process.on('exit', () => { if (_guardadoPendiente) _escribirHistorialSync(); });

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
    // Cada tag de Pixiv trae { name: '巨乳', translated_name: 'large breasts' }.
    // Antes solo se miraba `name`, así que las búsquedas en español/inglés descartaban
    // casi todas las obras encontradas por Pixiv (su tag está en japonés).
    const nombres = [];
    for (const tag of item.tags || []) {
        if (typeof tag === 'string') nombres.push(tag);
        else if (tag) {
            if (tag.name) nombres.push(tag.name);
            if (tag.translated_name) nombres.push(tag.translated_name);
        }
    }
    return nombres.map(tag => String(tag).toLowerCase().replace(/\s+/g, '_'));
}

function esPixivMenor(item) {
    return obtenerTagsPixiv(item).some(tag => PIXIV_MENORES_TAGS.has(tag));
}

function esConsultaMenorPixiv(query) {
    return String(query || '').toLowerCase()
        .split(/[\s+_,]+/)
        .some(token => PIXIV_MENORES_TAGS.has(token));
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

// ── Relevancia ──────────────────────────────────────────────────────────────
// Cada palabra pedida se compara con TODOS los tags de la obra (nombre original y traducción):
//   tag igual 1.0 · palabra completa dentro del tag 0.9 · plural/singular 0.85 ·
//   sinónimo 0.75-0.8 · parte de una palabra larga 0.7 · error de tipeo 0.6 · título 0.45
// "Cobertura" = promedio de esas coincidencias; las obras que cubren TODA la consulta ganan.
const PIXIV_PALABRAS_VACIAS = new Set([
    'the', 'of', 'and', 'or', 'de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'un', 'una', 'y',
    'a', 'r', '18', 'r18', 'girl', 'girls', 'boy', 'boys', 'anime', 'hentai',
]);

// Tags parecidos (valen un poco menos que el tag pedido)
const _SIN_BOOBS = ['breasts', 'large breasts', 'big breasts', 'huge breasts', 'oppai', '巨乳', 'おっぱい'];
const PIXIV_SINONIMOS = {
    ass: ['butt', 'big ass', 'large ass', 'ass focus', 'お尻', '尻'],
    butt: ['ass', 'big ass', 'お尻'],
    pussy: ['vagina', 'vulva', 'おまんこ', 'まんこ'],
    milf: ['mature female', 'mature woman', '熟女', '人妻'],
    boobs: _SIN_BOOBS,
    tits: _SIN_BOOBS,
    breasts: ['boobs', 'large breasts', 'big breasts', 'huge breasts', 'oppai', '巨乳', 'おっぱい'],
    paizuri: ['titfuck', 'パイズリ'],
    creampie: ['cum inside', '中出し'],
    neko: ['catgirl', 'cat girl', 'nekomimi', 'cat ears', '猫耳', 'ネコミミ'],
    catgirl: ['neko', 'cat girl', 'nekomimi', 'cat ears', '猫耳', 'ネコミミ'],
    femdom: ['female domination', 'dominatrix', '女王様'],
    trap: ['otoko no ko', 'crossdressing', '男の娘'],
    ecchi: ['エッチ', 'sexy'],
    ero: ['エロ', 'erotic'],
};

const esCJKPixiv = texto => /[\u3040-\u30ff\u3400-\u9fff]/.test(texto);

function palabrasPixiv(texto) {
    return String(texto || '').normalize('NFKC').toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

function singularPixiv(palabra) {
    return palabra.length > 3 ? palabra.replace(/(es|s)$/, '') : palabra;
}

// Coeficiente de Dice sobre pares de letras (tolera errores de tipeo)
function diceCoefPixiv(a, b) {
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    const pares = texto => {
        const mapa = new Map();
        for (let i = 0; i < texto.length - 1; i++) {
            const par = texto.slice(i, i + 2);
            mapa.set(par, (mapa.get(par) || 0) + 1);
        }
        return mapa;
    };
    const A = pares(a);
    const B = pares(b);
    let comunes = 0;
    for (const [par, n] of A) comunes += Math.min(n, B.get(par) || 0);
    return (2 * comunes) / (a.length - 1 + b.length - 1);
}

function prepararConsultaPixiv(query) {
    const tokens = [...new Set(
        palabrasPixiv(normalizarBusquedaPixiv(query))
            .filter(t => (t.length > 1 || esCJKPixiv(t)) && !PIXIV_PALABRAS_VACIAS.has(t))
    )];
    const sinonimos = tokens.map(t => (PIXIV_SINONIMOS[t] || []).map(x => palabrasPixiv(x).join(' ')));
    const bigramas = [];
    for (let i = 0; i < tokens.length - 1; i++) bigramas.push([tokens[i], tokens[i + 1]]);
    return { tokens, sinonimos, bigramas };
}

function similitudPalabraPixiv(token, tag) {
    if (tag.texto === token) return 1;
    if (tag.palabras.includes(token)) return 0.9;
    const base = singularPixiv(token);
    if (tag.palabras.some(w => singularPixiv(w) === base)) return 0.85;
    if ((token.length >= 5 || esCJKPixiv(token)) && tag.texto.includes(token)) return 0.7;
    if (token.length >= 6) {
        for (const w of tag.palabras) {
            if (w.length >= 5 && diceCoefPixiv(token, w) >= 0.85) return 0.6;
        }
    }
    return 0;
}

function similitudSinonimoPixiv(sinonimo, tag) {
    if (!sinonimo) return 0;
    if (tag.texto === sinonimo) return 0.8;
    if (tag.palabras.includes(sinonimo)) return 0.75;
    if (sinonimo.length >= 4 && tag.texto.includes(sinonimo)) return 0.7;
    return 0;
}

function tagsNormalizadosPixiv(item) {
    const lista = [];
    for (const tag of item.tags || []) {
        const nombres = typeof tag === 'string' ? [tag] : [tag?.name, tag?.translated_name];
        for (const nombre of nombres) {
            const palabras = palabrasPixiv(nombre);
            if (palabras.length) lista.push({ texto: palabras.join(' '), palabras });
        }
    }
    return lista;
}

function evaluarCoincidenciaPixiv(item, consulta) {
    const bookmarks = Number(item.total_bookmarks) || 0;
    const popularidad = Math.min(10, Math.log10(1 + bookmarks) * 2.5);   // desempate suave: 0-10
    if (!consulta.tokens.length) return { puntos: 100 + popularidad, cobertura: 1 };

    const tags = tagsNormalizadosPixiv(item);
    const tituloPalabras = palabrasPixiv(item.title);
    let suma = 0;
    consulta.tokens.forEach((token, i) => {
        let mejor = 0;
        for (const tag of tags) {
            let sim = similitudPalabraPixiv(token, tag);
            if (sim < 1) {
                for (const sin of consulta.sinonimos[i]) sim = Math.max(sim, similitudSinonimoPixiv(sin, tag));
            }
            if (sim > mejor) mejor = sim;
            if (mejor === 1) break;
        }
        if (mejor < 0.45 && tituloPalabras.includes(token)) mejor = 0.45;
        suma += mejor;
    });
    const cobertura = suma / consulta.tokens.length;

    // Bonus: palabras seguidas que aparecen juntas en un tag ("miku nakano" o "nakano miku")
    let bonus = 0;
    for (const [a, b] of consulta.bigramas) {
        if (tags.some(t => t.texto.includes(`${a} ${b}`) || t.texto.includes(`${b} ${a}`))) bonus += 12;
    }
    return { puntos: Math.round((cobertura * 100 + Math.min(bonus, 24) + popularidad) * 10) / 10, cobertura };
}

function puntuarCoincidenciaPixiv(item, query) {
    return evaluarCoincidenciaPixiv(item, prepararConsultaPixiv(query)).puntos;
}

// Copias con `_puntos` y `_cob` (cobertura 0-1) calculados contra la consulta ORIGINAL, de mejor a peor.
// Son copias para no ensuciar los objetos que viven en la caché.
function puntuarCandidatosPixiv(items, query) {
    const consulta = prepararConsultaPixiv(query);
    return items
        .map(item => {
            const r = evaluarCoincidenciaPixiv(item, consulta);
            return { ...item, _puntos: r.puntos, _cob: r.cobertura };
        })
        .sort((a, b) => b._puntos - a._puntos);
}

// Las mejores: las que están a menos de un 20% de la mejor puntuación (máx. 30)
function poolDePuntuadosPixiv(puntuados) {
    const mejor = puntuados[0]?._puntos || 0;
    let pool = puntuados.filter(c => c._puntos >= mejor * 0.8).slice(0, 30);
    if (pool.length < 6) pool = puntuados.slice(0, 12);
    return pool;
}

function poolRelevantePixiv(items, query) {
    return poolDePuntuadosPixiv(puntuarCandidatosPixiv(items, query));
}

// Orden de envío: obras nuevas del grupo más relevante (en desorden, para variar) →
// obras nuevas bastante relevantes → lo ya usado hace más tiempo. Así siempre sale algo muy parecido a lo pedido.
function elegirPorRelevanciaPixiv(puntuados, key) {
    if (!puntuados.length) return [];
    const mejor = puntuados[0]._puntos || 0;
    const pool = poolDePuntuadosPixiv(puntuados);
    const idsPool = new Set(pool.map(c => String(c.id)));
    const usados = obtenerHistorialReciente(key);
    const fechas = new Map(usados.map(i => [String(i.id), Number(i.usadoEn || 0)]));
    const esNuevo = c => !fechas.has(String(c.id));

    const nuevosPool = pool.filter(esNuevo);
    const aceptables = puntuados.filter(c => !idsPool.has(String(c.id)) && esNuevo(c) && c._puntos >= mejor * 0.5);
    const reusados = pool.filter(c => !esNuevo(c)).sort((a, b) => fechas.get(String(a.id)) - fechas.get(String(b.id)));
    return [...mezclarPixiv(nuevosPool), ...aceptables, ...reusados];
}

// Consultas de más a menos específica: completa → pares seguidos ("miku nakano") → palabras sueltas largas.
// Se detiene en cuanto hay suficientes obras que cubran toda la consulta.
function consultasRelajadasPixiv(limpio) {
    const t = limpio.split(' ').filter(Boolean);
    if (t.length <= 1) return [limpio];
    const lista = [limpio];
    for (let i = 0; i < t.length - 1 && lista.length < 3; i++) lista.push(`${t[i]} ${t[i + 1]}`);
    [...t].sort((a, b) => b.length - a.length).slice(0, 2).forEach(w => lista.push(w));
    return [...new Set(lista)].slice(0, 5);
}

function filtrarYOrdenarPixiv(items, query, { adulto = false, general = false } = {}) {
    const validos = items.filter(item => {
        if (esPixivGrafico(item)) return false;
        if (Number(item.x_restrict) >= 1 && esPixivMenor(item)) return false;
        if (adulto && Number(item.x_restrict) !== 1) return false;
        if (general && Number(item.x_restrict) !== 0) return false;
        return true;
    });
    const consulta = prepararConsultaPixiv(query);
    for (const item of validos) {
        const r = evaluarCoincidenciaPixiv(item, consulta);
        item._puntos = r.puntos;
        item._cob = r.cobertura;
    }
    // Si casi nada coincide (tags en japonés, títulos raros) se confía en Pixiv en vez de devolver vacío.
    const conCoincidencia = validos.filter(item => item._cob > 0);
    const lista = conCoincidencia.length >= 5 ? conCoincidencia : validos;
    return lista.sort((a, b) => b._puntos - a._puntos);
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
    const res = await PIXIV_HTTP.get(url, {
        responseType: 'arraybuffer',
        timeout: 20_000,
        headers: {
            'User-Agent': UA,
            'Referer': 'https://www.pixiv.net/',
        },
    });
    const buffer = Buffer.from(res.data);
    // Si Pixiv/Cloudflare responde con una página de error, no se manda como imagen
    if (!tipoImagen(buffer)) throw new Error('la respuesta no es una imagen');
    return buffer;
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
async function cmdPixiv(sock, jid, args, { nsfw = false } = {}) {
    if (!args.length) {
        await sock.sendMessage(jid, {
            text: [
                '🎨 *#pixiv / #px*',
                '',
                '• *#px <nombre>* → 1 imagen',
                '• *#px album <nombre>* → info + fotos en cascada',
                '• *#px info <nombre>* → lista larga de resultados',
                '• *#px pdf <nombre>* → PDF con todas las páginas',
                '• *#px video <nombre>* → video / ugoira',
                '• *#px <link o ID>* → descarga directa',
                '',
                '_Ejemplos:_',
                '#px miku',
                '#px album rem',
                '#px pdf hatsune miku',
            ].join('\n'),
        });
        return;
    }

    const entrada = args.join(' ').trim();
    const illustId = extraerIdPixiv(entrada) || extraerIdPixiv(args.slice(1).join(' '));
    const primerArg = (args[0] || '').toLowerCase();
    const modoVideo = /^(video|videos|ugoira)$/i.test(primerArg);
    const modoAlbum = /^(album|fotos|photos|galeria)$/i.test(primerArg);
    const modoPdf   = /^(pdf|todas|all|completo)$/i.test(primerArg);
    const modoInfo  = /^(info|informacion|lista)$/i.test(primerArg);

    if (illustId || esUrl(entrada)) {
        await manejarDescargaPixiv(sock, jid, illustId || entrada);
    } else if (modoVideo) {
        await manejarBusquedaVideoPixiv(sock, jid, args.slice(1).join(' ').trim() || 'video', { nsfw });
    } else if (modoInfo) {
        await manejarBusquedaPixiv(sock, jid, args.slice(1).join(' ').trim(), { nsfw, modo: 'info' });
    } else if (modoAlbum || modoPdf) {
        await manejarBusquedaPixiv(sock, jid, args.slice(1).join(' ').trim(), { nsfw, modo: modoPdf ? 'pdf' : 'album' });
    } else {
        await manejarBusquedaPixiv(sock, jid, entrada, { nsfw, modo: 'single' });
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

async function buscarVideoPixiv(query, { adulto = false, general = false } = {}) {
    if (adulto && esConsultaMenorPixiv(query)) return null;   // límite fijo
    const cliente = await obtenerCliente();
    if (!cliente) return null;
    // Si el usuario escribe solamente `#px video`, conservar "video" como
    // tag de Pixiv en vez de dejar una consulta vacía.
    const limpio = normalizarBusquedaPixiv(query);
    const consulta = limpio || 'video';

    const keyCache = `video:${adulto ? 'a' : general ? 'g' : 'x'}:${consulta.toLowerCase()}`;
    let candidatos = cacheLeerPixiv(keyCache);
    if (!candidatos) {
        // "うごイラ" es el tag con el que se publican los Ugoira en Pixiv.
        const pasadas = adulto ? ['R-18 うごイラ', 'R-18', undefined] : ['うごイラ', undefined];
        let ultimoError = null;
        candidatos = [];
        for (const etiquetaExtra of pasadas) {
            try {
                const resultados = limpio
                    ? await buscarVariantesPixiv(cliente, limpio, { sort: 'popular_desc', etiquetaExtra })
                    : await buscarResultadosPixiv(cliente, etiquetaExtra || 'うごイラ', { sort: 'popular_desc' });
                candidatos = filtrarYOrdenarPixiv(resultados, limpio, { adulto, general })
                    .filter(item => item.type === 'ugoira')
                    .filter(item => {
                        const tags = (item.tags || []).map(t => (typeof t === 'string' ? t : t.name || '').toLowerCase()).join(' ');
                        const title = (item.title || '').toLowerCase();
                        const text = (tags + ' ' + title).replace(/\s+/g, ' ');
                        if (/\b3d\b|3dcg|render|blender|cinema ?4d|maya|unity|unreal|mmorpg|vrchat|koikatsu|illustrio/.test(text)) return false;
                        if (item.total_bookmarks && item.total_bookmarks < 30) return false;
                        return true;
                    });
            } catch (err) {
                ultimoError = err;
            }
            if (candidatos.length) break;
        }
        if (!candidatos.length && ultimoError) throw ultimoError;
        candidatos = candidatos.slice(0, 300).map(compactarPixiv);
        // Shuffle to avoid always the same
        for (let i = candidatos.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [candidatos[i], candidatos[j]] = [candidatos[j], candidatos[i]];
        }
        if (candidatos.length) cacheGuardarPixiv(keyCache, candidatos);
    }

    const key = claveHistorialPixiv(consulta, 'video');
    for (const candidato of elegirPorRelevanciaPixiv(puntuarCandidatosPixiv(candidatos, limpio), key)) {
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

async function manejarBusquedaVideoPixiv(sock, jid, query, { nsfw = false } = {}) {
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

    // Silenciado para mandar solo el video
    try {
        let resultado = null;
        if (nsfw) resultado = await buscarVideoPixiv(query, { adulto: true });
        if (!resultado) resultado = await buscarVideoPixiv(query, { general: !nsfw });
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

// Ejecuta tareas async con un máximo de `limite` a la vez; nunca lanza, devuelve {ok,v|e} por tarea.
async function ejecutarConLimitePixiv(tareas, limite = PIXIV_CONCURRENCIA) {
    const salida = new Array(tareas.length);
    let siguiente = 0;
    const obreros = Array.from({ length: Math.min(limite, tareas.length) }, async () => {
        while (siguiente < tareas.length) {
            const idx = siguiente++;
            try { salida[idx] = { ok: true, v: await tareas[idx]() }; }
            catch (e) { salida[idx] = { ok: false, e }; }
        }
    });
    await Promise.all(obreros);
    return salida;
}

async function buscarResultadosPixiv(cliente, query, options = {}) {
    const objetivos = [...new Set(options.searchTargets || [
        'exact_match_for_tags',
        options.search_target || 'partial_match_for_tags',
    ])];
    const paginas = options.paginas || PIXIV_SEARCH_PAGES;
    const base = { include_translated_tag_results: true, search_ai_type: 1, ...options };   // 1 = incluir obras de IA
    delete base.searchTargets;
    delete base.paginas;

    // Cada página se pide con `offset` (30 por página), así todas viajan a la vez.
    const tareas = [];
    for (const searchTarget of objetivos) {
        for (let n = 0; n < paginas; n++) {
            tareas.push(async () => {
                const params = { ...base, search_target: searchTarget };
                if (n) params.offset = n * 30;
                const pagina = await cliente.searchIllust(query, params);
                return pagina?.illusts || [];
            });
        }
    }
    const respuestas = await ejecutarConLimitePixiv(tareas);

    const resultados = [];
    let ultimoError = null;
    for (const r of respuestas) {
        if (r.ok) resultados.push(...r.v);
        else ultimoError = r.e;
    }
    if (!resultados.length && ultimoError) {
        console.error(`[Pixiv] Error buscando "${query}":`, ultimoError.message);
        throw ultimoError;
    }
    return [...new Map(resultados.map(item => [String(item.id), item])).values()];
}

async function buscarVariantesPixiv(cliente, query, options = {}) {
    const { etiquetaExtra, ...resto } = options;
    const respuestas = await Promise.allSettled(consultasAlternativasPixiv(query).map(consulta =>
        buscarResultadosPixiv(
            cliente,
            etiquetaExtra ? `${consulta} ${etiquetaExtra}` : consulta,
            { ...resto, searchTargets: ['exact_match_for_tags', 'partial_match_for_tags'] }
        )
    ));
    const resultados = [];
    let ultimoError = null;
    for (const r of respuestas) {
        if (r.status === 'fulfilled') resultados.push(...r.value);
        else ultimoError = r.reason;
    }
    if (!resultados.length && ultimoError) throw ultimoError;
    return [...new Map(resultados.map(item => [String(item.id), item])).values()];
}

// ── Caché de candidatos (10 min): repetir la misma búsqueda responde al instante ──
const cacheCandidatosPixiv = new Map();

function cacheLeerPixiv(key) {
    const hit = cacheCandidatosPixiv.get(key);
    if (!hit) return null;
    if (Date.now() - hit.t > PIXIV_CACHE_TTL) { cacheCandidatosPixiv.delete(key); return null; }
    return hit.valor;
}

function cacheGuardarPixiv(key, valor) {
    cacheCandidatosPixiv.delete(key);
    cacheCandidatosPixiv.set(key, { t: Date.now(), valor });
    while (cacheCandidatosPixiv.size > PIXIV_CACHE_MAX) {
        cacheCandidatosPixiv.delete(cacheCandidatosPixiv.keys().next().value);
    }
}

// Solo lo necesario de cada obra (la respuesta completa de Pixiv pesa mucho en memoria)
function compactarPixiv(item) {
    return {
        id: item.id,
        type: item.type,
        x_restrict: item.x_restrict,
        title: item.title,
        tags: (item.tags || []).map(t => (typeof t === 'string' ? t : { name: t.name, translated_name: t.translated_name })),
        image_urls: { large: item.image_urls?.large, medium: item.image_urls?.medium },
        meta_single_page: { original_image_url: item.meta_single_page?.original_image_url },
        user: { name: item.user?.name },
        total_bookmarks: item.total_bookmarks,
        page_count: item.page_count,
    };
}

function urlImagenPixiv(item) {
    return item.image_urls?.large || item.image_urls?.medium || item.meta_single_page?.original_image_url;
}

// Obras R-18 con imagen para una consulta. Primero con el tag "R-18" (así Pixiv devuelve
// obras adultas y no lo más popular de todo el sitio); si salen pocas, se completa sin el tag.
async function candidatosAdultosPixiv(cliente, limpio) {
    const key = `adulto:${limpio.toLowerCase()}`;
    const guardado = cacheLeerPixiv(key);
    if (guardado) return guardado;

    const intentos = [
        () => buscarVariantesPixiv(cliente, limpio, { sort: 'popular_desc', etiquetaExtra: 'R-18' }),
        () => buscarVariantesPixiv(cliente, limpio, { sort: 'popular_desc' }),
    ];
    let candidatos = [];
    let ultimoError = null;
    for (const intento of intentos) {
        try {
            const nuevos = filtrarYOrdenarPixiv(await intento(), limpio, { adulto: true })
                .filter(item => item.type !== 'ugoira' && urlImagenPixiv(item));
            candidatos = [...new Map([...candidatos, ...nuevos].map(i => [String(i.id), i])).values()];
        } catch (err) {
            ultimoError = err;
        }
        if (candidatos.length >= 8) break;
    }
    if (!candidatos.length) {
        if (ultimoError) throw ultimoError;
        return [];
    }
    const compactos = candidatos.slice(0, 200).map(compactarPixiv);
    cacheGuardarPixiv(key, compactos);
    return compactos;
}

// Descarga de 2 en 2: las dos primeras compiten y gana la que llegue antes; si fallan, siguen las demás.
async function descargarPrimeroDisponiblePixiv(lista, key) {
    const intentar = async item => {
        const url = urlImagenPixiv(item);
        const buffer = await descargarImagenPixiv(url);
        if (!buffer || buffer.length < 2000) throw new Error('imagen vacía');
        return { item, url, buffer };
    };
    for (let i = 0; i < lista.length && i < 8; i += 2) {
        try {
            const ganador = await Promise.any(lista.slice(i, i + 2).map(intentar));
            registrarResultadoPixiv(key, { id: ganador.item.id, url: ganador.url });
            return ganador.buffer;
        } catch (err) {
            const causa = err.errors?.[0] || err;
            console.error('[Pixiv] Error descargando ilustración:', causa.message);
        }
    }
    return null;
}

async function buscarImagenPixiv(query) {
    const limpio = normalizarBusquedaPixiv(query);
    if (esConsultaMenorPixiv(limpio)) return null;   // límite fijo, ver PIXIV_MENORES_TAGS
    const cliente = await obtenerCliente();
    if (!cliente) return null;

    const reunidos = new Map();
    let puntuados = [];
    let ultimoError = null;
    for (const consulta of consultasRelajadasPixiv(limpio)) {
        try {
            for (const c of await candidatosAdultosPixiv(cliente, consulta)) reunidos.set(String(c.id), c);
        } catch (err) {
            ultimoError = err;
        }
        // Siempre se puntúa contra lo que el usuario pidió (no contra la consulta aflojada)
        puntuados = puntuarCandidatosPixiv([...reunidos.values()], limpio);
        if (puntuados.filter(c => c._cob >= 0.99).length >= 6) break;
    }
    if (!puntuados.length) {
        if (ultimoError) throw ultimoError;
        return null;
    }

    const key = claveHistorialPixiv(limpio, 'image');
    return descargarPrimeroDisponiblePixiv(elegirPorRelevanciaPixiv(puntuados, key), key);
}

// ── Búsqueda por nombre ───────────────────────────────────────────────────
async function manejarBusquedaPixiv(sock, jid, query, { nsfw = false, modo = "single" } = {}) {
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

    // Buscando solo para modos no-single
    if (modo !== 'single' && modo !== 'info' && modo !== 'pdf') {
        await sock.sendMessage(jid, { text: `🔍 Buscando en Pixiv: *${query}*...` });
    }

    try {
        const soloIlustraciones = i => i.type === 'illust' || i.type === 'manga';
        let ilustraciones = [];
        if (nsfw && !esConsultaMenorPixiv(query)) {
            // Grupo con NSFW: primero obras R-18 (tag "R-18"); si salen pocas se completa con el resto.
            const conTag = await buscarVariantesPixiv(cliente, query, {
                sort: 'popular_desc',
                etiquetaExtra: 'R-18',
            }).catch(() => []);
            ilustraciones = filtrarYOrdenarPixiv(conTag, query, { adulto: true }).filter(soloIlustraciones);
        }
        if (ilustraciones.length < 6) {
            const normales = await buscarVariantesPixiv(cliente, query, { sort: 'popular_desc' });
            // Sin NSFW en el grupo solo se muestran obras generales (x_restrict 0).
            const resto = filtrarYOrdenarPixiv(normales, query, { general: !nsfw }).filter(soloIlustraciones);
            ilustraciones = [...new Map([...ilustraciones, ...resto].map(i => [String(i.id), i])).values()];
        }

        if (!ilustraciones.length) {
            await sock.sendMessage(jid, { text: `❌ No encontré ilustraciones para: *${query}*` });
            return;
        }

        const top = elegirCandidatosPixiv(
            ilustraciones,
            claveHistorialPixiv(query, 'search')
        ).slice(0, 6);

        // Modo single: solo manda la imagen, sin texto
        if (modo === 'single') {
            const primera = top[0];
            const url = primera.meta_single_page?.original_image_url
                || primera.image_urls?.large
                || primera.image_urls?.medium;
            if (url) {
                const buf = await descargarImagenPixiv(url);
                await sock.sendMessage(jid, { image: buf });
            }
            return;
        }

        if (modo === 'pdf') {
            const obra = top[0];
            let detalle = obra;
            try {
                const full = await cliente.illustDetail(obra.id);
                if (full && full.illust) detalle = full.illust;
            } catch (e) {}

            const pages = (detalle.meta_pages && detalle.meta_pages.length)
                ? detalle.meta_pages
                : [detalle.meta_single_page || detalle];
            const urls = pages.map(p => (p.image_urls && (p.image_urls.original || p.image_urls.large || p.image_urls.medium))).filter(Boolean);

            const coverUrl = urls[0];
            if (coverUrl) {
                const coverBuf = await descargarImagenPixiv(coverUrl);
                const caption = [
                    '*' + (detalle.title || 'Sin titulo') + '*',
                    'Artista: ' + (detalle.user && detalle.user.name || 'Desconocido'),
                    'Likes: ' + (detalle.total_bookmarks || 0).toLocaleString(),
                    'Paginas: ' + urls.length,
                    'Link: https://www.pixiv.net/artworks/' + detalle.id,
                ].join('\n');
                await sock.sendMessage(jid, { image: coverBuf, caption });
            }

            if (urls.length > 1) {
                const PDFDocument = require('pdfkit');
                const sharp = require('sharp');
                const doc = new PDFDocument({ autoFirstPage: false, margin: 0, compress: true });
                const chunks = [];
                doc.on('data', c => chunks.push(c));
                const pdfPromise = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));

                for (const url of urls) {
                    try {
                        const buf = await descargarImagenPixiv(url);
                        const meta = await sharp(buf).metadata();
                        if (!meta.width || !meta.height) continue;
                        const ancho = 595;
                        const alto = Math.round(ancho * meta.height / meta.width);
                        doc.addPage({ size: [ancho, alto], margin: 0 });
                        doc.image(buf, 0, 0, { width: ancho, height: alto });
                    } catch (e) {}
                }
                doc.end();
                const pdfBuf = await pdfPromise;
                await sock.sendMessage(jid, {
                    document: pdfBuf,
                    mimetype: 'application/pdf',
                    fileName: (detalle.title || 'pixiv') + '_' + detalle.id + '.pdf',
                });
            }
            return;
        }

        // Modo album: info + fotos en cascada
        if (modo === 'album') {
            const info = top.slice(0, 4).map((il, i) => {
                return (i+1) + '. ' + (il.title || 'Sin titulo') + ' - ' + (il.user?.name || '?') + ' ❤️' + (il.total_bookmarks||0);
            }).join('\n');
            await sock.sendMessage(jid, { text: '📸 *Álbum: ' + query + '*\n\n' + info + '\n\n_Enviando fotos..._' });

            for (const il of top.slice(0, 6)) {
                const url = il.meta_single_page?.original_image_url || il.image_urls?.large || il.image_urls?.medium;
                if (!url) continue;
                try {
                    const buf = await descargarImagenPixiv(url);
                    await sock.sendMessage(jid, { image: buf });
                } catch {}
            }
            return;
        }

        // Modo info: solo lista larga compacta
        if (modo === 'info') {
            const muchos = (ilustraciones.length > top.length ? ilustraciones : top).slice(0, 25);
            const listaInfo = muchos.map((il, i) => {
                const tags = (il.tags || []).slice(0, 2).map(t => typeof t === 'string' ? t : t.name).filter(Boolean).join(', ');
                return (i+1) + '. *' + (il.title || 'Sin titulo') + '*\n   ✏️ ' + (il.user?.name || '?') + '  ❤️ ' + (il.total_bookmarks||0) + '\n   🏷️ ' + tags + '\n   🔗 #pixiv ' + il.id;
            }).join('\n\n');
            await sock.sendMessage(jid, {
                text: '📋 *Info Pixiv: ' + query + '*\n_(' + ilustraciones.length + ' encontradas)_\n\n' + listaInfo + '\n\n_Usa #pixiv <ID> para ver una._'
            });
            return;
        }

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

{
    const t = setTimeout(() => {
        if (process.env.PIXIV_REFRESH_TOKEN) obtenerCliente().catch(() => {});
    }, 4000);
    if (t.unref) t.unref();
}

module.exports = {
    cmdPixiv,
    obtenerCliente,
    descargarImagenPixiv,
    buscarImagenPixiv,
    buscarVideoPixiv,
    _internos: {
        obtenerTagsPixiv, filtrarYOrdenarPixiv, esPixivGrafico, esPixivMenor, esConsultaMenorPixiv,
        buscarResultadosPixiv, manejarBusquedaPixiv,
        puntuarCoincidenciaPixiv, puntuarCandidatosPixiv, elegirPorRelevanciaPixiv, poolRelevantePixiv, prepararConsultaPixiv,
        limpiarCachePixiv: () => cacheCandidatosPixiv.clear(),
    },
};
