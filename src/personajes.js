const fs = require('fs');
const path = require('path');
const axios = require('axios');

const { cargarUsuarios, guardarUsuarios } = require('./database');
const { encodeBooruTags } = require('./utils');
const { verificarGacha } = require('./permisos');
const { resolverJid } = require('./lidResolver');
const { H, SH, F, FS, FI, FE, FC, FA, OK, ERR, WARN, INFO, DIV, barra } = require('./style');
const { buscarPinsDirecto } = require('./pinterest');
const { descargarImagenSegura, descargarPrimeraValida } = require('./descargaSegura');
const { obtenerCliente: _pixivCliente, descargarImagenPixiv: _pixivDescargar, _internos: _pixivInt } = require('./pixiv');
const { nombreCorto, serieCorta, cortarEnPalabra, generoTexto, nombreLimpio, serieBase } = require('./gachaTexto');

const personajesPath = path.join(__dirname, '../src/personajes.json');

// ── Cache en memoria para no leer JSON en cada comando ──────────────────────
let _cache = null;
function getPersonajes() {
    if (_cache) return _cache;
    if (!fs.existsSync(personajesPath)) return [];
    _cache = JSON.parse(fs.readFileSync(personajesPath)).personajes || [];
    return _cache;
}

function invalidarCache() { _cache = null; }

// ── BUG 4 FIX: Validar integridad de personajes.json al cargar ───────────
// Detecta: tags duplicados, tags vacíos, y nombres duplicados.
// Solo imprime advertencias en consola — no bloquea el arranque del bot.
function validarIntegridadPersonajes() {
    try {
        const lista = getPersonajes();
        if (!lista.length) return;

        const tagsSeen    = new Map(); // tag → primer índice
        const idsSeen     = new Map(); // id  → primer índice
        const nombresSeen = new Map(); // nombre → primer índice
        let advertencias  = 0;

        lista.forEach((p, i) => {
            // ── Tag vacío o ausente ──────────────────────────────────────────
            if (!p.tag || !String(p.tag).trim()) {
                console.warn(`[GACHA WARN] Personaje sin tag: "${p.nombre}" (índice ${i})`);
                advertencias++;
            } else {
                const tagKey = String(p.tag).toLowerCase().trim();
                if (tagsSeen.has(tagKey)) {
                    console.warn(`[GACHA WARN] Tag duplicado "${p.tag}" en "${p.nombre}" (índice ${i}) y "${lista[tagsSeen.get(tagKey)].nombre}" (índice ${tagsSeen.get(tagKey)})`);
                    advertencias++;
                } else {
                    tagsSeen.set(tagKey, i);
                }
            }

            // ── ID único ausente o duplicado ─────────────────────────────────
            if (!p.id || !String(p.id).trim()) {
                console.warn(`[GACHA WARN] Personaje sin id interno: "${p.nombre}" (índice ${i}) — ejecuta el script de migración de IDs`);
                advertencias++;
            } else {
                const idKey = String(p.id).toLowerCase().trim();
                if (idsSeen.has(idKey)) {
                    console.warn(`[GACHA WARN] ID duplicado "${p.id}" en "${p.nombre}" (índice ${i}) y "${lista[idsSeen.get(idKey)].nombre}" (índice ${idsSeen.get(idKey)})`);
                    advertencias++;
                } else {
                    idsSeen.set(idKey, i);
                }
            }

            // ── Nombre duplicado (visible, no bloquea, solo informa) ─────────
            if (p.nombre) {
                const nombreKey = String(p.nombre).toLowerCase().trim();
                if (nombresSeen.has(nombreKey)) {
                    console.warn(`[GACHA WARN] Nombre duplicado "${p.nombre}" (índice ${i}) ya existe en índice ${nombresSeen.get(nombreKey)} — considera diferenciarlo (ej: "${p.nombre} (${p.serie})")`);
                    advertencias++;
                } else {
                    nombresSeen.set(nombreKey, i);
                }
            }

            // ── Valor inválido ────────────────────────────────────────────────
            if (!p.valor || typeof p.valor !== 'number' || p.valor <= 0) {
                console.warn(`[GACHA WARN] Valor inválido en "${p.nombre}" (índice ${i}): ${p.valor}`);
                advertencias++;
            }

            // ── Serie vacía ───────────────────────────────────────────────────
            if (!p.serie || !String(p.serie).trim()) {
                console.warn(`[GACHA WARN] Serie vacía en "${p.nombre}" (índice ${i})`);
                advertencias++;
            }
        });

        if (advertencias === 0) {
            console.log(`[GACHA] ✅ ${lista.length} personajes cargados sin problemas de integridad.`);
        } else {
            console.warn(`[GACHA] ⚠️  ${lista.length} personajes cargados con ${advertencias} advertencia(s). Revisa los mensajes anteriores.`);
        }
    } catch (e) {
        console.error('[GACHA] Error al validar integridad de personajes:', e.message);
    }
}

function cargarJSON(ruta) {
    if (!fs.existsSync(ruta)) return {};
    try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { return {}; }
}

// Guardado atómico: escribe en .tmp y renombra para evitar corrupción (punto 5)
function guardarJSON(ruta, data) {
    const tmp = ruta + '.tmp';
    try {
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, ruta);
    } catch (e) {
        try { fs.unlinkSync(tmp); } catch { }
        throw e;
    }
}

function msToTime(ms) {
    const minutos = Math.floor((ms / (1000 * 60)) % 60);
    const segundos = Math.floor((ms / 1000) % 60);
    return `${minutos}m ${segundos}s`;
}

function _tiempoRelativo(ts) {
    if (!ts) return 'nunca';
    const diff = Date.now() - ts;
    const min  = Math.floor(diff / 60000);
    const hrs  = Math.floor(diff / 3600000);
    const dias = Math.floor(diff / 86400000);
    if (min  < 1)  return 'hace un momento';
    if (min  < 60) return `hace ${min}m`;
    if (hrs  < 24) return `hace ${hrs}h`;
    return `hace ${dias}d`;
}

function barraCooldown(restante, total) {
    return barra(total - restante, total, 10);
}

// Expiración del personaje rolleado y cooldown del claim
const ROLL_EXPIRACION = 3 * 60 * 1000;   // 3 minutos para reclamar el personaje
const CLAIM_COOLDOWN  = 3 * 60 * 1000;   // 3min de cooldown entre claims

// Ventana de protección: el roller tiene prioridad exclusiva durante 10 segundos
const CLAIM_PRIORITY_WINDOW = 10 * 1000; // 10 segundos

// ── Rolls activos por grupo (en memoria + disco) ─────────────────────────────
// Estructura: Map<groupId, { nombre, rollerJid, rollTime }>
// Permite validar que el claim por citación provenga de un roll reciente real
const pendingGroupRolls = new Map();

// ── Persistencia de rolls activos ────────────────────────────────────────────
// Escribe data/rolls_activos.json en cada cambio; se recarga al arrancar.
// Los rolls cuyo rollTime supere ROLL_EXPIRACION se descartan al cargar.
const ROLLS_PATH = path.join(__dirname, '../data/rolls_activos.json');

function _persistirRolls() {
    try {
        const obj = {};
        for (const [gid, roll] of pendingGroupRolls) obj[gid] = roll;
        fs.writeFileSync(ROLLS_PATH, JSON.stringify(obj, null, 2));
    } catch { /* no bloquear el comando si el disco falla */ }
}

// Garantizar flush de rolls pendientes aunque el proceso muera abruptamente (G-01)
process.on('exit',   _persistirRolls);
process.on('SIGTERM', () => { _persistirRolls(); process.exit(0); });

// IIFE: carga los rolls no expirados al iniciar el módulo
(function _cargarRolls() {
    try {
        if (!fs.existsSync(ROLLS_PATH)) return;
        const data = JSON.parse(fs.readFileSync(ROLLS_PATH, 'utf8'));
        const ahora = Date.now();
        let cargados = 0;
        for (const [gid, roll] of Object.entries(data || {})) {
            if (typeof roll.rollTime === 'number' && ahora - roll.rollTime < ROLL_EXPIRACION) {
                pendingGroupRolls.set(gid, roll);
                cargados++;
            }
        }
        if (cargados > 0) console.log(`[GACHA] 🎲 ${cargados} roll(s) activo(s) restaurado(s) desde disco.`);
    } catch { /* JSON corrupto u otro error — empezar vacío */ }
})();

// ── Intercambios pendientes de confirmación ──────────────────────────────────
// Clave: `${groupId}:${objetivoJid}` — el objetivo debe aceptar con #accepttrade
// Valor: { senderJid, miNombre, suNombre, timestamp }
const pendingTrades = new Map();
const TRADE_EXPIRA = 3 * 60 * 1000; // 3 minutos para aceptar

// ── Confirmaciones de borrado de harem pendientes ────────────────────────────
// Clave: senderJid — el owner confirma con #deleteharem @user confirm
const pendingHaremDelete = new Map();
const HAREM_DELETE_EXPIRA = 60 * 1000; // 60 segundos para confirmar

// Buscar GIF/video animado de personaje (para #cvideo)
async function buscarVideoPersonaje(tag) {
    if (!tag) return null;
    const tagLimpio = tag.trim().replace(/\s+/g, '_');
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
    const filtros = ['+animated+rating:general', '+animated+rating:safe', '+animated', '+gif'];
    for (const filtro of filtros) {
        // Gelbooru animados
        try {
            const pid = Math.floor(Math.random() * 3);
            const res = await axios.get(
                `https://gelbooru.com/index.php?page=dapi&s=post&q=index&json=1&limit=60&tags=${encodeBooruTags(tagLimpio + filtro)}&pid=${pid}`,
                { timeout: 12000, headers }
            );
            const data = res.data;
            const posts = Array.isArray(data) ? data : (Array.isArray(data?.post) ? data.post : (Array.isArray(data?.posts) ? data.posts : []));
            const animados = posts.filter(p => p.file_url && /\.(gif|mp4|webm)$/i.test(p.file_url));
            if (animados.length) return animados[Math.floor(Math.random() * animados.length)].file_url;
        } catch { }
        // Safebooru animados
        try {
            const pid = Math.floor(Math.random() * 3);
            const res = await axios.get(
                `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=60&tags=${encodeBooruTags(tagLimpio + filtro)}&pid=${pid}`,
                { timeout: 12000, headers }
            );
            const rawSafe = res.data;
            const posts = Array.isArray(rawSafe) ? rawSafe : (Array.isArray(rawSafe?.post) ? rawSafe.post : (Array.isArray(rawSafe?.posts) ? rawSafe.posts : []));
            const animados = posts.filter(p => p.file_url && /\.(gif|mp4|webm)$/i.test(p.file_url));
            if (animados.length) return animados[Math.floor(Math.random() * animados.length)].file_url;
        } catch { }
    }
    // Tenor (gifs públicos) — intenta nombre limpio
    try {
        const consulta = encodeURIComponent(tagLimpio.replace(/_/g, ' ') + ' anime');
        const res = await axios.get(
            `https://g.tenor.com/v1/search?q=${consulta}&limit=20&media_filter=minimal&contentfilter=high`,
            { timeout: 10000, headers }
        );
        const results = res.data?.results || [];
        const urls = results
            .map(r => r.media?.[0]?.gif?.url || r.media?.[0]?.mp4?.url)
            .filter(Boolean);
        if (urls.length) return urls[Math.floor(Math.random() * urls.length)];
    } catch { }
    return null;
}

// Usa el JID completo como clave (ej: 123456789@s.whatsapp.net o @lid)
function asegurarUsuario(usuarios, jid) {
    if (!usuarios[jid]) {
        usuarios[jid] = { monedas: 100000, harem: [], cooldowns: {}, claimMsg: null, claimMsgGrupo: {}, ventas: [], votosPersonaje: {}, haremGrupo: {}, ventasGrupo: {} };
    }
    const u = usuarios[jid];
    if (!u.harem) u.harem = [];
    if (!u.cooldowns) u.cooldowns = {};
    if (u.monedas === undefined) u.monedas = 0;
    if (!u.claimMsg) u.claimMsg = null;
    if (!u.claimMsgGrupo) u.claimMsgGrupo = {};
    if (!u.ventas) u.ventas = [];
    if (!u.votosPersonaje) u.votosPersonaje = {};
    if (!u.haremGrupo) u.haremGrupo = {};
    if (!u.ventasGrupo) u.ventasGrupo = {};
    return u;
}

function getUsuarioPersonajes(senderJid) {
    const usuarios = cargarUsuarios();
    const u = asegurarUsuario(usuarios, senderJid);
    return { usuarios, u };
}

// ── Obtener imagen de un personaje ──────────────────────────────────────────
async function buscarImagenPersonaje(tag) {
    if (!tag) return null;
    const tagLimpio = tag.trim().replace(/\s+/g, '_');
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

    function parseSafebooru(raw) {
        const posts = Array.isArray(raw) ? raw
            : Array.isArray(raw?.post) ? raw.post
            : Array.isArray(raw?.posts) ? raw.posts : [];
        return posts.filter(p => {
            const url = p.file_url || (p.directory && p.image ? `https://safebooru.org//images/${p.directory}/${p.image}` : '');
            return url && /\.(jpg|jpeg|png|webp)$/i.test(url);
        }).map(p => p.file_url || `https://safebooru.org//images/${p.directory}/${p.image}`);
    }

    // 1. Safebooru — sin filtro de rating (más resultados), siempre pid=0 primero
    for (const filtro of ['', '+rating:safe']) {
        for (const pid of [0, Math.floor(Math.random() * 8) + 1]) {
            try {
                const res = await axios.get(
                    `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=60&tags=${encodeBooruTags(tagLimpio + filtro)}&pid=${pid}`,
                    { timeout: 10000, headers }
                );
                const urls = parseSafebooru(res.data);
                if (urls.length) return urls[Math.floor(Math.random() * urls.length)];
            } catch { }
        }
    }

    // 2. Yande.re — excelente cobertura de personajes anime
    for (const pid of [1, Math.floor(Math.random() * 5) + 1]) {
        try {
            const res = await axios.get(
                `https://yande.re/post.json?tags=${encodeBooruTags(tagLimpio)}&limit=40&page=${pid}`,
                { timeout: 10000, headers }
            );
            const posts = (res.data || []).filter(p => p.file_url && /\.(jpg|jpeg|png|webp)$/i.test(p.file_url));
            if (posts.length) return posts[Math.floor(Math.random() * posts.length)].file_url;
        } catch { }
    }

    // 3. Konachan
    try {
        const res = await axios.get(
            `https://konachan.net/post.json?tags=${encodeBooruTags(tagLimpio)}&limit=40`,
            { timeout: 10000, headers }
        );
        const posts = (res.data || []).filter(p => p.file_url && /\.(jpg|jpeg|png|webp)$/i.test(p.file_url));
        if (posts.length) return posts[Math.floor(Math.random() * posts.length)].file_url;
    } catch { }

    // 4. Safebooru con solo el nombre base del personaje (sin serie)
    const nombreBase = tagLimpio.split('_').slice(0, 2).join('_');
    if (nombreBase !== tagLimpio) {
        try {
            const res = await axios.get(
                `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=40&tags=${encodeBooruTags(nombreBase)}&pid=0`,
                { timeout: 10000, headers }
            );
            const urls = parseSafebooru(res.data);
            if (urls.length) return urls[Math.floor(Math.random() * urls.length)];
        } catch { }
    }

    return null;
}

// ── Búsqueda en Danbooru (índice distinto, más cobertura) ───────────────────
async function _buscarDanbooru(tagQuery) {
    const headers  = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
    const tagLimpio = tagQuery.trim().replace(/\s+/g, '_');
    try {
        const res = await axios.get(
            `https://danbooru.donmai.us/posts.json?tags=${encodeBooruTags(tagLimpio)}&limit=40&random=true`,
            { timeout: 12000, headers }
        );
        const posts = (Array.isArray(res.data) ? res.data : []).filter(p =>
            p.file_url && /\.(jpg|jpeg|png|webp)$/i.test(p.file_url) && p.rating !== 'e'
        );
        if (posts.length) return posts[Math.floor(Math.random() * posts.length)].file_url;
    } catch { }
    return null;
}

// ── Búsqueda en Rule34 (contenido explícito, sin filtro de rating) ──────────
async function _buscarRule34(tagQuery) {
    const headers   = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
    const tagLimpio = tagQuery.trim().replace(/\s+/g, '_');
    try {
        const res = await axios.get(
            `https://api.rule34.xxx/index.php?page=dapi&s=post&q=index&json=1&limit=40&tags=${encodeBooruTags(tagLimpio)}`,
            { timeout: 12000, headers }
        );
        const posts = (Array.isArray(res.data) ? res.data : []).filter(p =>
            p.file_url && /\.(jpg|jpeg|png|webp)$/i.test(p.file_url)
        );
        if (posts.length) return posts[Math.floor(Math.random() * posts.length)].file_url;
    } catch { }
    return null;
}

// ── Búsqueda en Gelbooru sin filtro de rating (incluye NSFW) ───────────────
async function _buscarGelbooruNSFW(tagQuery) {
    const headers   = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
    const tagLimpio = tagQuery.trim().replace(/\s+/g, '_');
    for (const pid of [0, Math.floor(Math.random() * 10) + 1]) {
        try {
            const res = await axios.get(
                `https://gelbooru.com/index.php?page=dapi&s=post&q=index&json=1&limit=40&tags=${encodeBooruTags(tagLimpio)}&pid=${pid}`,
                { timeout: 12000, headers }
            );
            const posts = (res.data?.post || []).filter(p =>
                p.file_url && /\.(jpg|jpeg|png|webp)$/i.test(p.file_url)
            );
            if (posts.length) return posts[Math.floor(Math.random() * posts.length)].file_url;
        } catch { }
    }
    return null;
}

// ── Generar variaciones de nombre para niveles de fallback ──────────────────
function _generarVariacionesNombre(nombre, tag, aliases) {
    const vistos     = new Set([tag.toLowerCase(), nombre.toLowerCase().replace(/\s+/g, '_')]);
    const variaciones = [];

    const agregar = v => {
        const limpio = (v || '').toLowerCase().replace(/\s+/g, '_').replace(/[^\w_]/g, '').trim();
        if (limpio.length > 1 && !vistos.has(limpio)) {
            vistos.add(limpio);
            variaciones.push(limpio);
        }
    };

    // Aliases explícitos del JSON
    for (const a of (Array.isArray(aliases) ? aliases : [])) agregar(String(a));

    // Tag sin el sufijo de serie: "accelerator_(toaru)" → "accelerator"
    const tagSinSerie = tag.replace(/_?\([^)]*\)$/, '').trim();
    if (tagSinSerie) agregar(tagSinSerie);

    // Primer nombre del personaje
    const primerNombre = nombre.split(/[\s_]+/)[0];
    if (primerNombre) agregar(primerNombre);

    // Nombre completo sin caracteres especiales
    const nombreSimple = nombre.replace(/[^a-zA-Z0-9\s]/g, '').trim();
    if (nombreSimple !== nombre) agregar(nombreSimple);

    return variaciones;
}

// ── Convierte nombre de serie a tag booru corto ─────────────────────────────
// "Darling in the FranXX" → "darling_in_the_franxx"
// "Re:Zero"               → "re:zero"
// "KonoSuba"              → "konosuba"
function serieATagBooru(serie) {
    return (serie || '')
        .toLowerCase()
        .replace(/[^\w:\s]/g, ' ')   // mantener : para re:zero, sword art: etc.
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .trim();
}

// ── Busca en Safebooru y Danbooru con MÚLTIPLES TAGS separados ──────────────
// Permite hacer "megumin konosuba" como dos tags AND, no como un solo tag
async function buscarPersonajeMultiTag(tagsStr) {
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
    const encoded = encodeBooruTags(tagsStr); // preserva el espacio como separador de tags

    function parseSafebooru(raw) {
        const posts = Array.isArray(raw) ? raw
            : Array.isArray(raw?.post) ? raw.post
            : Array.isArray(raw?.posts) ? raw.posts : [];
        return posts.filter(p => {
            const url = p.file_url || (p.directory && p.image ? `https://safebooru.org//images/${p.directory}/${p.image}` : '');
            return url && /\.(jpg|jpeg|png|webp)$/i.test(url);
        }).map(p => p.file_url || `https://safebooru.org//images/${p.directory}/${p.image}`);
    }

    // Safebooru con nombre+serie
    for (const pid of [0, Math.floor(Math.random() * 5) + 1]) {
        try {
            const res = await axios.get(
                `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=40&tags=${encoded}&pid=${pid}`,
                { timeout: 10000, headers }
            );
            const urls = parseSafebooru(res.data);
            if (urls.length) return urls[Math.floor(Math.random() * urls.length)];
        } catch { }
    }

    // Danbooru con nombre+serie (SFW)
    try {
        const res = await axios.get(
            `https://danbooru.donmai.us/posts.json?tags=${encoded}+rating:general&limit=40&random=true`,
            { timeout: 12000, headers }
        );
        const posts = (Array.isArray(res.data) ? res.data : []).filter(p =>
            p.file_url && /\.(jpg|jpeg|png|webp)$/i.test(p.file_url) && !p.is_deleted
        );
        if (posts.length) return posts[Math.floor(Math.random() * posts.length)].large_file_url || posts[Math.floor(Math.random() * posts.length)].file_url;
    } catch { }

    return null;
}

// ══════════════════════════════════════════════════════════════════════════════
//  SISTEMA DE POOLS PARALELOS
//
//  Cada función "_pool*" recibe un array de variantes de búsqueda ordenadas de
//  más específica a más genérica y retorna el batch de la PRIMERA query que
//  devuelva resultados (cascade). Si ninguna query tiene resultados, retorna [].
//
//  Todas las fuentes activas corren en paralelo; se elige la fuente de mayor
//  prioridad (primera en el array fuentes[]) que devolvió resultados —
//  NO "la que más imágenes tiene" para evitar que fuentes ruidosas ganen.
//
//  Fuentes SFW:  Safebooru, Konachan.com, Danbooru (SFW), Pinterest
//  Fuentes NSFW: Gelbooru, Rule34, Danbooru (sin filtro), Yande.re,
//                Konachan.net, TBIB, Xbooru, HypnoHub, e621
// ══════════════════════════════════════════════════════════════════════════════

const _IMG_RE = /\.(jpg|jpeg|png|webp)(\?.*)?$/i;
const _HDR    = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36' };

function _normTag(str) {
    return (str || '').trim().toLowerCase().replace(/\s+/g, '_').replace(/[^\w_:()]/g, '');
}

// Normaliza un query multi-tag (ej: "yor_forger spy_x_family") preservando el
// espacio como separador AND de la API booru. Cada palabra se normaliza por separado.
// Los boorus interpretan los espacios en &tags= como AND entre tags.
// Maneja valores falsy/null/no-string igual que _normTag para evitar throws en pool functions.
function _normMultiTag(q) {
    return String(q || '').trim().split(/\s+/).map(w => _normTag(w)).filter(Boolean).join(' ');
}

function _parseGelbooruPosts(raw) {
    const posts = Array.isArray(raw) ? raw
        : Array.isArray(raw?.post)   ? raw.post
        : Array.isArray(raw?.posts)  ? raw.posts : [];
    return posts.map(p => p.file_url).filter(u => u && _IMG_RE.test(u));
}

function _parseSafebooruPosts(raw) {
    const posts = Array.isArray(raw) ? raw
        : Array.isArray(raw?.post)   ? raw.post
        : Array.isArray(raw?.posts)  ? raw.posts : [];
    return posts.map(p => p.file_url || (p.directory && p.image
        ? `https://safebooru.org//images/${p.directory}/${p.image}` : null))
        .filter(u => u && _IMG_RE.test(u));
}

function _parseMoebooruPosts(raw) {
    return (Array.isArray(raw) ? raw : [])
        .map(p => p.file_url || p.sample_url)
        .filter(u => u && _IMG_RE.test(u));
}

async function _poolSafebooru(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        const batch = new Set();
        for (const pid of [0, 1]) {
            try {
                const r = await axios.get(
                    `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=100&tags=${encodeBooruTags(tag)}&pid=${pid}`,
                    { timeout: 10000, headers: _HDR }
                );
                _parseSafebooruPosts(r.data).forEach(u => batch.add(u));
            } catch { }
        }
        if (batch.size > 0) return [...batch];
    }
    return [];
}

async function _poolYandere(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        const batch = new Set();
        for (const page of [1, 2]) {
            try {
                const r = await axios.get(
                    `https://yande.re/post.json?tags=${encodeBooruTags(tag)}&limit=100&page=${page}`,
                    { timeout: 10000, headers: _HDR }
                );
                _parseMoebooruPosts(r.data).forEach(u => batch.add(u));
            } catch { }
        }
        if (batch.size > 0) return [...batch];
    }
    return [];
}

async function _poolKonachanCom(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://konachan.com/post.json?tags=${encodeBooruTags(tag)}&limit=100`,
                { timeout: 10000, headers: _HDR }
            );
            const batch = _parseMoebooruPosts(r.data);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolDanbooruSFW(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://danbooru.donmai.us/posts.json?tags=${encodeBooruTags(tag)}&limit=100`,
                { timeout: 12000, headers: _HDR }
            );
            const batch = (Array.isArray(r.data) ? r.data : [])
                .filter(p => p.file_url && _IMG_RE.test(p.file_url) && p.rating !== 'e')
                .map(p => p.file_url);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

// Si los pines traen título, se prefieren los que mencionan el nombre del personaje
function filtrarPinsPorNombre(pines, nombre) {
    const tokens = _palabrasTag(nombreLimpio(nombre)).filter(w => w.length >= 3);
    if (!tokens.length) return pines;
    const coinciden = pines.filter(p => {
        const t = _palabrasTag(p.titulo || '');
        return tokens.every(tok => t.includes(tok));
    });
    return coinciden.length >= 3 ? coinciden : pines;
}

async function _poolPinterestGacha(nombre, serie) {
    try {
        // Siempre nombre + serie (sirve para anime, juegos, películas...): "Ayane" a secas devuelve a
        // cualquier Ayane. Un nombre de una sola palabra sin serie no se busca.
        const limpio = nombreLimpio(nombre);
        const serieTxt = serieBase(serie);
        const qs = [];
        if (limpio && serieTxt) { qs.push(`${limpio} ${serieTxt}`); qs.push(`${limpio} ${serieTxt} fanart`); }
        else if (limpio.split(' ').length >= 2) qs.push(`${limpio} anime`);

        const respuestas = await Promise.allSettled(qs.map(q => buscarPinsDirecto(q)));
        const pines = [];
        const vistos = new Set();
        for (const r of respuestas) {
            if (r.status !== 'fulfilled') continue;
            for (const pin of r.value) {
                if (pin.url && !vistos.has(pin.url)) { vistos.add(pin.url); pines.push(pin); }
            }
        }
        return filtrarPinsPorNombre(pines, nombre).map(p => p.url);
    } catch { return []; }
}

// ── Descarga segura de imágenes: ver descargaSegura.js ─────────────────────
const _descargarImagenSegura = descargarImagenSegura;
const _descargarPrimeraValida = descargarPrimeraValida;

// Fuentes en orden de prioridad; devuelve la primera imagen que SÍ se pueda descargar y abrir
async function _descargarDePools(pools) {
    for (const pool of pools) {
        const mezcladas = [...pool.urls].sort(() => Math.random() - 0.5);
        const buffer = await _descargarPrimeraValida(mezcladas);
        if (buffer) return { buffer, fuente: pool.nombre, total: pool.urls.length };
        console.warn(`[Personaje] ⚠️ ${pool.nombre}: ninguna de sus imágenes se pudo descargar`);
    }
    return null;
}

// Manda la carta con imagen; si WhatsApp rechaza la imagen, manda el texto para poder reclamar igual
async function _enviarCartaConImagen(sock, jid, imgResult, caption, Q, extra = {}) {
    try {
        if (imgResult?.buffer) return await sock.sendMessage(jid, { image: imgResult.buffer, caption, ...extra }, Q);
        if (imgResult?.url)    return await sock.sendMessage(jid, { image: { url: imgResult.url }, caption, ...extra }, Q);
    } catch (e) {
        console.error('[Personaje] No se pudo enviar la imagen, se manda solo el texto:', e.message);
    }
    return sock.sendMessage(jid, { text: caption, ...extra }, Q);
}

async function _poolGelbooru(queries) {
    const GELBOORU_API_PARAMS = '&api_key=98f554258c88c44f4dd28ccde0c28f36682b2a992490ab35ebcc7baf7e196a86d7550b174bce577b8cc3f544e9b3ad0f6aeb09ad63bf89a9141cc3eddb6fbfd2&user_id=1917269';
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        const batch = new Set();
        for (const pid of [0, 1]) {
            try {
                const r = await axios.get(
                    `https://gelbooru.com/index.php?page=dapi&s=post&q=index&json=1&limit=100&tags=${encodeBooruTags(tag)}&pid=${pid}${GELBOORU_API_PARAMS}`,
                    { timeout: 12000, headers: _HDR }
                );
                _parseGelbooruPosts(r.data).forEach(u => batch.add(u));
            } catch { }
        }
        if (batch.size > 0) return [...batch];
    }
    return [];
}

async function _poolRule34(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://api.rule34.xxx/index.php?page=dapi&s=post&q=index&json=1&limit=100&tags=${encodeBooruTags(tag)}`,
                { timeout: 12000, headers: _HDR }
            );
            const batch = (Array.isArray(r.data) ? r.data : [])
                .filter(p => p.file_url && _IMG_RE.test(p.file_url))
                .map(p => p.file_url);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolDanbooruNSFW(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://danbooru.donmai.us/posts.json?tags=${encodeBooruTags(tag)}&limit=100`,
                { timeout: 12000, headers: _HDR }
            );
            const batch = (Array.isArray(r.data) ? r.data : [])
                .filter(p => p.file_url && _IMG_RE.test(p.file_url))
                .map(p => p.file_url);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolKonachanNet(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://konachan.net/post.json?tags=${encodeBooruTags(tag)}&limit=100`,
                { timeout: 10000, headers: _HDR }
            );
            const batch = _parseMoebooruPosts(r.data);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolTBIB(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://tbib.org/index.php?page=dapi&s=post&q=index&json=1&limit=100&tags=${encodeBooruTags(tag)}`,
                { timeout: 12000, headers: _HDR }
            );
            const batch = _parseGelbooruPosts(r.data);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolXbooru(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://xbooru.com/index.php?page=dapi&s=post&q=index&json=1&limit=100&tags=${encodeBooruTags(tag)}`,
                { timeout: 12000, headers: _HDR }
            );
            const batch = _parseGelbooruPosts(r.data);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolHypnoHub(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://hypnohub.net/index.php?page=dapi&s=post&q=index&json=1&limit=100&tags=${encodeBooruTags(tag)}`,
                { timeout: 12000, headers: _HDR }
            );
            const batch = _parseGelbooruPosts(r.data);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

async function _poolE621(queries) {
    for (const q of queries) {
        const tag = _normMultiTag(q); if (!tag) continue;
        try {
            const r = await axios.get(
                `https://e621.net/posts.json?tags=${encodeBooruTags(tag)}&limit=40`,
                { timeout: 12000, headers: { 'User-Agent': 'NexusBot/1.0 (gacha image search)' } }
            );
            const batch = (r.data?.posts || [])
                .filter(p => p.file?.url && _IMG_RE.test(p.file.url))
                .map(p => p.file.url);
            if (batch.length > 0) return batch;
        } catch { }
    }
    return [];
}

// ── Paso 0: Pixiv — requiere PIXIV_REFRESH_TOKEN ────────────────────────────
//  Descarga el buffer directamente (pximg.net exige Referer de pixiv.net).
//  Devuelve un Buffer con la imagen, o null si no hay token / no hay resultados.
// ─────────────────────────────────────────────────────────────────────────────
async function _tryPixiv(queries, nsfw) {
    try {
        const cliente = await _pixivCliente();
        if (!cliente) return null;

        // Una consulta: página aleatoria (0-4 → hasta 150 obras distintas por tag); si esa página
        // viene vacía se reintenta con la primera. Solo se descartan las obras grotescas (R-18G / gore);
        // en modo NSFW se piden obras R-18 y en modo normal cualquiera.
        const intentarQuery = async q => {
            const searchQ = nsfw ? `${q} R-18` : q;
            const offsetAleatorio = Math.floor(Math.random() * 5) * 30;
            const offsetsAIntentar = offsetAleatorio === 0 ? [0] : [offsetAleatorio, 0];
            for (const offset of offsetsAIntentar) {
                const res = await cliente.searchIllust(searchQ, {
                    search_target: 'partial_match_for_tags',
                    sort: 'popular_desc',
                    include_translated_tag_results: true,   // tags en inglés encuentran obras con tag japonés
                    search_ai_type: 1,                      // incluir obras generadas con IA
                    offset,
                });
                const ilusts = (res?.illusts || []).filter(i =>
                    (i.type === 'illust' || i.type === 'manga') &&
                    !_pixivInt.esPixivGrafico(i) &&
                    !(Number(i.x_restrict) >= 1 && _pixivInt.esPixivMenor(i)) &&
                    (!nsfw || Number(i.x_restrict) === 1)
                );
                if (!ilusts.length) continue;

                // Entre las obras más parecidas al personaje pedido (no cualquiera de la página) y solo si
                // cubren casi todo lo pedido (nombre + serie): mejor otra fuente que un personaje equivocado.
                const pool = _pixivInt.poolRelevantePixiv(ilusts, q).filter(c => c._cob >= 0.7);
                if (!pool.length) continue;
                const il = pool[Math.floor(Math.random() * pool.length)];
                const url = il.image_urls?.large || il.image_urls?.medium;
                if (!url) continue;

                const buf = await _pixivDescargar(url);
                if (buf?.length > 2000) {
                    console.log(`[Pixiv] ✅ "${q}"${nsfw ? ' [NSFW]' : ''} → ${il.title} (❤️${il.total_bookmarks}) [offset:${offset}]`);
                    return buf;
                }
            }
            return null;
        };
        const seguro = q => intentarQuery(q).catch(e => {
            console.warn(`[Pixiv] ⚠️ "${q}" → ${e.message}`);
            return null;
        });

        // Las dos consultas más precisas arrancan a la vez; se usa la primera si dio imagen
        // (es la más específica) y si no, la segunda, que ya viene en camino.
        const [q1, q2] = queries;
        if (!q1) return null;
        const p1 = seguro(q1);
        const p2 = q2 ? seguro(q2) : Promise.resolve(null);
        return (await p1) || (await p2);
    } catch { return null; }
}

// ── Búsqueda de imagen con pools paralelos ────────────────────────────────────
//
//  PASO 0: Pixiv (si hay PIXIV_REFRESH_TOKEN) → devuelve { buffer }
//  PASO 1: Todas las demás fuentes en PARALELO → devuelve { url }
//  Gana la fuente con MÁS imágenes; se devuelve una URL al azar de ese pool.
//  Modo SFW:  Safebooru + Yande.re + Konachan.com + Danbooru(SFW) + Pinterest
//  Modo NSFW: Gelbooru + Rule34 + Danbooru(all) + Konachan.net +
//             TBIB + Xbooru + HypnoHub + e621 + (SFW como respaldo)
//
//  RETORNO: { buffer: Buffer } | { url: string } | null
// ──────────────────────────────────────────────────────────────────────────────
// ── Resolución del tag REAL del personaje en Danbooru ───────────────────────
// Los tags de personajes.json son aproximados (ej: "ayane_okusora" no existe; el real es
// "ayane_(blue_archive)"). Se busca el tag verdadero en Danbooru y se VERIFICA contra el nombre y la
// serie del personaje, así "Ayane" de Blue Archive nunca se confunde con la de Dead or Alive.
// El resultado se guarda en data/personaje_tags.json (una sola consulta por personaje).
const TAGS_PERSONAJES_PATH = path.join(__dirname, '../data/personaje_tags.json');
const TAGS_NEGATIVOS_TTL = 14 * 24 * 60 * 60 * 1000;
const _PALABRAS_SERIE_VACIAS = new Set(['the', 'animation', 'anime', 'season', 'movie', 'part', 'final', 'ova', 'tv', 'specials', 'special']);
let _tagsResueltos = null;
let _tagsGuardadoPendiente = null;

function _cargarTagsResueltos() {
    if (_tagsResueltos) return _tagsResueltos;
    try { _tagsResueltos = JSON.parse(fs.readFileSync(TAGS_PERSONAJES_PATH, 'utf8')) || {}; } catch { _tagsResueltos = {}; }
    return _tagsResueltos;
}

function _guardarTagsResueltos() {
    if (_tagsGuardadoPendiente) return;
    _tagsGuardadoPendiente = setTimeout(() => {
        _tagsGuardadoPendiente = null;
        try {
            fs.mkdirSync(path.dirname(TAGS_PERSONAJES_PATH), { recursive: true });
            fs.writeFile(TAGS_PERSONAJES_PATH, JSON.stringify(_tagsResueltos), () => {});
        } catch { /* no bloquear el comando */ }
    }, 1500);
    if (_tagsGuardadoPendiente.unref) _tagsGuardadoPendiente.unref();
}

function _palabrasTag(texto) {
    return String(texto || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .split(/[^a-z0-9]+/).filter(Boolean);
}

// Puntaje de un tag candidato de Danbooru para este personaje (null = no sirve)
function _evaluarTagDanbooru(nombreTokens, serieTokens, tagNombre, postCount) {
    const m = String(tagNombre).match(/^(.*?)_\((.+)\)$/);
    const baseW = _palabrasTag(m ? m[1] : tagNombre);
    const sufW  = m ? _palabrasTag(m[2]) : [];
    if (!baseW.length || !nombreTokens.length) return null;

    const hit = nombreTokens.filter(t => baseW.includes(t)).length;
    const cobertura = hit / nombreTokens.length;
    const extra = baseW.filter(w => !nombreTokens.includes(w)).length;
    const serieHits = serieTokens.filter(t => sufW.includes(t) || baseW.includes(t)).length;
    const lc = Math.log10((postCount || 0) + 1);

    if (!m) {
        // Sin sufijo de serie no se puede verificar la serie: solo nombres completos (2+ palabras)
        if (nombreTokens.length < 2 || cobertura < 1 || extra > 1) return null;
        return 10 - 2 * extra + lc;
    }
    // Con sufijo "(serie)": la serie del tag tiene que coincidir con la del personaje
    if (serieHits < 1 || cobertura < 0.5 || extra > 1) return null;
    return cobertura * 10 + serieHits * 6 - 2 * extra + lc;
}

async function resolverTagPersonaje(personaje) {
    const id = String(personaje.id || personaje.nombre || '');
    if (!id) return null;
    const cache = _cargarTagsResueltos();
    const previo = cache[id];
    if (previo && (previo.tag || Date.now() - previo.t < TAGS_NEGATIVOS_TTL)) return previo.tag || null;

    const nombreTokens = [...new Set(_palabrasTag(nombreLimpio(personaje.nombre)).filter(w => w.length >= 2 || /^\d$/.test(w)))];
    const serieTokens  = [...new Set(_palabrasTag(serieBase(personaje.serie)).filter(w => w.length >= 3 && !_PALABRAS_SERIE_VACIAS.has(w)))];
    if (!nombreTokens.length) return null;

    const porLargo = [...nombreTokens].sort((a, b) => b.length - a.length);
    const patrones = [];
    if (serieTokens.length) patrones.push(`*${porLargo[0]}*${[...serieTokens].sort((a, b) => b.length - a.length)[0]}*`);
    patrones.push(`*${porLargo[0]}*`);
    if (porLargo[1]) patrones.push(`*${porLargo[1]}*`);

    const respuestas = await Promise.allSettled(patrones.map(pat => axios.get('https://danbooru.donmai.us/tags.json', {
        params: { 'search[name_matches]': pat, 'search[category]': 4, 'search[order]': 'count', limit: 60 },
        timeout: 7000,
        headers: _HDR,
    })));

    const candidatos = new Map();
    let huboRespuesta = false;
    for (const r of respuestas) {
        if (r.status !== 'fulfilled') continue;
        huboRespuesta = true;
        for (const t of (Array.isArray(r.value.data) ? r.value.data : [])) {
            if (t?.name) candidatos.set(t.name, t.post_count || 0);
        }
    }
    if (!huboRespuesta) return null;   // sin red: no se guarda, se reintenta después

    let mejor = null, mejorPuntaje = -Infinity;
    for (const [nombreTag, posts] of candidatos) {
        const puntaje = _evaluarTagDanbooru(nombreTokens, serieTokens, nombreTag, posts);
        if (puntaje !== null && puntaje > mejorPuntaje) { mejor = nombreTag; mejorPuntaje = puntaje; }
    }
    // Nombre de una sola palabra con tag simple ("megumin"): Danbooru solo deja el tag sin sufijo cuando
    // el nombre NO es ambiguo. Se acepta si es un personaje muy conocido (2000+ imágenes) o si sus
    // imágenes pertenecen a la serie del personaje (la base a veces abrevia: "Konosuba").
    if (!mejor && nombreTokens.length === 1 && candidatos.has(nombreTokens[0]) && candidatos.get(nombreTokens[0]) >= 2000) {
        mejor = nombreTokens[0];
    } else if (!mejor && nombreTokens.length === 1 && candidatos.has(nombreTokens[0]) && serieTokens.length) {
        try {
            const r = await axios.get('https://danbooru.donmai.us/posts.json', {
                params: { tags: nombreTokens[0], limit: 20 }, timeout: 7000, headers: _HDR,
            });
            const coincideSerie = (Array.isArray(r.data) ? r.data : []).some(post =>
                _palabrasTag(String(post.tag_string_copyright || '').replace(/_/g, ' ')).some(w => serieTokens.includes(w)));
            if (coincideSerie) mejor = nombreTokens[0];
        } catch { /* sin verificar → no se usa */ }
    }
    cache[id] = { tag: mejor, t: Date.now() };
    _guardarTagsResueltos();
    if (mejor) console.log(`[Personaje] 🏷️  "${personaje.nombre}" → tag verificado: ${mejor}`);
    return mejor;
}

// Búsquedas de imagen, de más a menos precisa. NUNCA el primer nombre suelto ("ayane"): trae
// a cualquier personaje con ese nombre.
function construirQueriesPersonaje(personaje, tagReal) {
    const tag = (personaje.tag || '').trim();
    const nombre = nombreLimpio(personaje.nombre);
    const serie = (personaje.serie || '').trim();
    const aliases = personaje.alias || personaje.aliases || [];
    const nombreTag = _normTag(nombre);
    const palabras = nombreTag.split('_').filter(Boolean);
    const nombreCompleto = palabras.length >= 2;
    const serieTag = serieATagBooru(serieBase(serie));

    const vistos = new Set();
    const queries = [];
    const add = v => {
        const t = _normMultiTag(v);
        if (t.length > 1 && !vistos.has(t)) { vistos.add(t); queries.push(t); }
    };
    if (tagReal) { add(`${tagReal} solo`); add(tagReal); }        // tag verificado (y sin grupos)
    if (nombreTag && serieTag) add(`${nombreTag} ${serieTag}`);     // nombre + serie como AND
    if (/[_\s]/.test(tag.replace(/_?\([^)]*\)$/, '')) || /\(/.test(tag)) add(tag);   // tag de la base de datos (no un nombre suelto)
    if (nombreCompleto) add([...palabras].reverse().join('_'));     // orden japonés: okusora_ayane
    if (nombreCompleto) add(nombreTag);
    for (const a of (Array.isArray(aliases) ? aliases : [])) { if (/[_\s]/.test(String(a).trim())) add(String(a)); }
    const sinSufijo = tag.replace(/_?\([^)]*\)$/, '').trim();
    if (sinSufijo.includes('_')) add(sinSufijo);                    // solo si tiene 2+ palabras

    const pixivQueries = [];
    const pv = new Set();
    const addPQ = v => {
        const t = _normMultiTag(v);
        if (t.length > 1 && !pv.has(t)) { pv.add(t); pixivQueries.push(t); }
    };
    if (nombreTag && serieTag) addPQ(`${nombreTag} ${serieTag}`);   // nombre + serie: máxima precisión
    if (nombreCompleto) addPQ(nombreTag);                           // nombre completo (2+ palabras)

    return { queries, pixivQueries };
}

async function buscarImagenPersonajeConFallback(personaje, nsfw = false) {
    const nombre = (personaje.nombre || '').trim();
    const serie  = (personaje.serie  || '').trim();

    // Tag verificado del personaje (null si no se pudo confirmar)
    let tagReal = null;
    try { tagReal = await resolverTagPersonaje(personaje); } catch { /* se usa el respaldo */ }

    const { queries, pixivQueries } = construirQueriesPersonaje(personaje, tagReal);

    // ── PASO 0: Pixiv — solo en modo NSFW ─────────────────────────────────
    if (nsfw && pixivQueries.length) {
        const pixivBuf = await _tryPixiv(pixivQueries, true);
        if (pixivBuf) return { buffer: pixivBuf };
    }

    // ── Fuentes ────────────────────────────────────────────────────────────
    const sfwSources  = [
        { name: 'safebooru',    fn: () => _poolSafebooru(queries)       },
        { name: 'konachan.com', fn: () => _poolKonachanCom(queries)     },
        { name: 'danbooru-sfw', fn: () => _poolDanbooruSFW(queries)     },
        { name: 'pinterest',    fn: () => _poolPinterestGacha(nombre, serie) },
    ];
    const nsfwSources = [
        { name: 'gelbooru',     fn: () => _poolGelbooru(queries)        },
        { name: 'rule34',       fn: () => _poolRule34(queries)          },
        { name: 'danbooru',     fn: () => _poolDanbooruNSFW(queries)    },
        { name: 'yande.re',     fn: () => _poolYandere(queries)         },
        { name: 'konachan.net', fn: () => _poolKonachanNet(queries)     },
        { name: 'tbib',         fn: () => _poolTBIB(queries)            },
        { name: 'xbooru',       fn: () => _poolXbooru(queries)          },
        { name: 'hypnohub',     fn: () => _poolHypnoHub(queries)        },
        { name: 'e621',         fn: () => _poolE621(queries)            },
    ];
    const fuentes = nsfw ? [...nsfwSources, ...sfwSources] : sfwSources;

    // ── Ejecutar todas las fuentes en PARALELO ─────────────────────────────
    const resultados = await Promise.allSettled(fuentes.map(s => s.fn()));
    const pools = resultados
        .map((r, i) => ({
            nombre: fuentes[i].name,
            urls: (r.status === 'fulfilled' && Array.isArray(r.value)) ? r.value : [],
        }))
        .filter(p => p.urls.length > 0);

    if (!pools.length) {
        console.log(`[Personaje]${nsfw ? '[NSFW]' : ''} ❌ "${nombre}" (${serie}) → sin imagen segura (${fuentes.length} fuentes, tag: ${tagReal || 'sin verificar'})`);
        return null;
    }

    // La fuente de mayor prioridad cuya imagen SÍ se pueda descargar y abrir (el orden se conserva)
    const resumen = pools.map(p => `${p.nombre}:${p.urls.length}`).join(' | ');
    const descargada = await _descargarDePools(pools);
    if (!descargada) {
        console.log(`[Personaje]${nsfw ? '[NSFW]' : ''} ❌ "${nombre}" (${serie}) → había ${pools.length} fuentes pero ninguna imagen se pudo descargar [${resumen}]`);
        return null;
    }
    console.log(`[Personaje]${nsfw ? '[NSFW]' : ''} ✅ "${nombre}" (${serie}) → ${descargada.fuente} (${descargada.total} imgs, 1° de ${pools.length} fuentes) [${resumen}] tag: ${tagReal || '—'}`);
    return { buffer: descargada.buffer };
}

// ── Búsqueda de imagen/portada de una serie/anime/juego/película ────────────
//
//  Cascada:  Jikan (MAL anime) → Jikan (manga/LN) → AniList → Kitsu → null
//  Sin API keys. Devuelve { imgUrl, titulo, tipo, score } o null.
// ─────────────────────────────────────────────────────────────────────────────
async function buscarImagenSerie(query) {
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
    const q       = (query || '').trim();
    if (!q) return null;

    // 1. Jikan v4 — Anime (MyAnimeList)
    try {
        const res = await axios.get(
            `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(q)}&limit=5&sfw=false`,
            { timeout: 12000, headers }
        );
        const items = res.data?.data || [];
        // Preferir match exacto o el primero con imagen
        const match = items.find(a =>
            a.title?.toLowerCase() === q.toLowerCase() ||
            a.title_english?.toLowerCase() === q.toLowerCase()
        ) || items[0];
        if (match?.images?.jpg?.large_image_url) {
            return {
                imgUrl : match.images.jpg.large_image_url,
                titulo : match.title_english || match.title,
                tipo   : match.type || 'Anime',
                score  : match.score ? `⭐ ${match.score}` : '',
                sinopsis: (match.synopsis || '').slice(0, 200).replace(/<[^>]+>/g, ''),
            };
        }
    } catch { }

    // 2. Jikan v4 — Manga / Novela ligera
    try {
        const res = await axios.get(
            `https://api.jikan.moe/v4/manga?q=${encodeURIComponent(q)}&limit=5`,
            { timeout: 12000, headers }
        );
        const items = res.data?.data || [];
        const match = items.find(a => a.title?.toLowerCase() === q.toLowerCase()) || items[0];
        if (match?.images?.jpg?.large_image_url) {
            return {
                imgUrl : match.images.jpg.large_image_url,
                titulo : match.title_english || match.title,
                tipo   : match.type || 'Manga',
                score  : match.score ? `⭐ ${match.score}` : '',
                sinopsis: (match.synopsis || '').slice(0, 200).replace(/<[^>]+>/g, ''),
            };
        }
    } catch { }

    // 3. AniList (GraphQL) — fallback anime/manga
    try {
        const gql = `{ Media(search: ${JSON.stringify(q)}, sort: SEARCH_MATCH) {
            title { romaji english }
            coverImage { extraLarge }
            type
            averageScore
            description(asHtml: false)
        }}`;
        const res = await axios.post(
            'https://graphql.anilist.co',
            { query: gql },
            { timeout: 12000, headers: { ...headers, 'Content-Type': 'application/json' } }
        );
        const m = res.data?.data?.Media;
        if (m?.coverImage?.extraLarge) {
            return {
                imgUrl : m.coverImage.extraLarge,
                titulo : m.title?.english || m.title?.romaji,
                tipo   : m.type || 'Anime',
                score  : m.averageScore ? `⭐ ${(m.averageScore / 10).toFixed(1)}` : '',
                sinopsis: (m.description || '').slice(0, 200).replace(/<[^>]+>/g, ''),
            };
        }
    } catch { }

    // 4. Kitsu — último fallback anime
    try {
        const res = await axios.get(
            `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(q)}&page[limit]=3`,
            { timeout: 12000, headers: { ...headers, Accept: 'application/vnd.api+json' } }
        );
        const item = res.data?.data?.[0];
        const img  = item?.attributes?.posterImage?.large || item?.attributes?.posterImage?.original;
        if (img) {
            return {
                imgUrl : img,
                titulo : item.attributes?.titles?.en || item.attributes?.canonicalTitle,
                tipo   : 'Anime',
                score  : item.attributes?.averageRating
                    ? `⭐ ${(parseFloat(item.attributes.averageRating) / 10).toFixed(1)}` : '',
                sinopsis: (item.attributes?.synopsis || '').slice(0, 200),
            };
        }
    } catch { }

    return null;
}

// ── Helpers por grupo ────────────────────────────────────────────────────────
function getHaremGrupo(u, groupId) {
    if (!u.haremGrupo) u.haremGrupo = {};
    if (!u.haremGrupo[groupId]) u.haremGrupo[groupId] = [];
    return u.haremGrupo[groupId];
}

// Vista combinada para mostrar: personajes del grupo + legado global (sin duplicar)
function getHaremDisplay(u, groupId) {
    const grupoHarem = getHaremGrupo(u, groupId);
    const legacyHarem = (u.harem || []);
    const nombresGrupo = new Set(grupoHarem.map(p => (typeof p === 'string' ? p : p.nombre)?.toLowerCase()));
    const soloLegacy = legacyHarem.filter(p => {
        const n = (typeof p === 'string' ? p : p.nombre)?.toLowerCase();
        return n && !nombresGrupo.has(n);
    });
    return [...grupoHarem, ...soloLegacy];
}

function getVentasGrupo(u, groupId) {
    if (!u.ventasGrupo) u.ventasGrupo = {};
    if (!u.ventasGrupo[groupId]) u.ventasGrupo[groupId] = [];
    return u.ventasGrupo[groupId];
}

// ── Estado del personaje (Libre / Reclamado) — por grupo ────────────────────
// Acepta el objeto personaje completo (o solo nombre como fallback legacy)
function obtenerEstadoGrupo(entrada, groupId) {
    return obtenerDuenoPersonajeGrupo(entrada, groupId) ? 'Reclamado' : 'Libre';
}

/**
 * obtenerDuenoPersonajeGrupo — busca quién tiene un personaje en el grupo.
 *
 * Acepta un objeto personaje (con id) o solo un nombre (string).
 * Busca primero por id único, luego por nombre como fallback legacy.
 */
function obtenerDuenoPersonajeGrupo(entrada, groupId) {
    const entradaId     = typeof entrada === 'object' ? entrada?.id     : null;
    const entradaNombre = typeof entrada === 'object' ? entrada?.nombre : entrada;
    const n = String(entradaNombre || '').toLowerCase();

    const usuarios = cargarUsuarios();
    for (const [uid, ud] of Object.entries(usuarios)) {
        const h = getHaremGrupo(ud, groupId);
        const found = h.some(p => {
            const pId     = typeof p === 'object' ? p?.id : null;
            const pNombre = (typeof p === 'string' ? p : p?.nombre) || '';
            if (entradaId && pId) return entradaId === pId;
            return pNombre.toLowerCase() === n;
        });
        if (found) return uid;
    }
    return null;
}

// ── Migración: limpiar duplicados del harem global (u.harem) ────────────────
function migracionDuplicados() {
    try {
        const usuarios = cargarUsuarios();
        const mapa = {}; // nombre → [uid, ...]

        for (const [uid, ud] of Object.entries(usuarios)) {
            for (const p of (ud.harem || [])) {
                const nombre = (typeof p === 'string' ? p : p.nombre)?.toLowerCase?.();
                if (!nombre) continue;
                if (!mapa[nombre]) mapa[nombre] = [];
                mapa[nombre].push(uid);
            }
        }

        let cambios = 0;
        const log = [];
        for (const [nombre, uids] of Object.entries(mapa)) {
            if (uids.length < 2) continue;
            // Hay duplicados — eliminar de todos y compensar 50k cada uno
            for (const uid of uids) {
                const ud = usuarios[uid];
                if (!ud) continue;
                const antes = (ud.harem || []).length;
                ud.harem = (ud.harem || []).filter(p => {
                    const n = (typeof p === 'string' ? p : p.nombre)?.toLowerCase?.();
                    return n !== nombre;
                });
                if (ud.harem.length < antes) {
                    ud.monedas = (ud.monedas || 0) + 50000;
                    cambios++;
                    log.push(`  [+50k] ${uid.split('@')[0]} — ${nombre}`);
                }
                usuarios[uid] = ud;
            }
        }

        if (cambios > 0) {
            guardarUsuarios(usuarios);
            console.log(`[MIGRACIÓN] Se eliminaron ${cambios} personaje(s) duplicado(s) del harem global y se compensaron 50,000 ⓃNC cada uno:`);
            log.forEach(l => console.log(l));
        }
    } catch (e) {
        console.error('[MIGRACIÓN] Error en migración de duplicados:', e.message);
    }
}

function normalizarPersonajeHarem(personaje) {
    // Incluimos id y tag para que las búsquedas internas sean precisas
    // aunque el nombre tenga duplicados o variaciones ortográficas.
    // El campo 'nombre' sigue siendo el que el usuario VE.
    // El campo 'id'  es el identificador interno único (basado en el tag limpio).
    // El campo 'tag' se usa para buscar imágenes en Safebooru/Yande.re/Konachan.
    return {
        nombre:   personaje.nombre,
        serie:    personaje.serie,
        genero:   personaje.genero,
        valor:    personaje.valor,
        favorito: false,
        ...(personaje.id  ? { id:  personaje.id  } : {}),
        ...(personaje.tag ? { tag: personaje.tag } : {}),
    };
}

function obtenerNombrePersonajeValor(personaje) {
    return (typeof personaje === 'string' ? personaje : personaje?.nombre || '').trim();
}

/**
 * estaEnHarem — comprueba si un personaje ya está en el harem del usuario.
 *
 * Estrategia de búsqueda (de más a menos precisa):
 * 1. Si la entrada buscada tiene un campo `id` y la entrada del harem también
 *    tiene `id`, se compara por ID único. Esto es inmune a nombres duplicados.
 * 2. Si no hay IDs disponibles, se compara por nombre exacto (como antes).
 *    Esto mantiene compatibilidad con harams guardados antes de la migración.
 *
 * @param {Array}  harem   Lista de personajes del usuario.
 * @param {string|object} entrada Personaje a buscar. Puede ser string (nombre)
 *                                u objeto { nombre, id, tag, ... }.
 */
function estaEnHarem(harem, entrada) {
    const entradaId = typeof entrada === 'object' ? entrada?.id : null;
    const entradaNombre = String(
        typeof entrada === 'string' ? entrada : (entrada?.nombre || '')
    ).toLowerCase();

    return (harem || []).some(h => {
        const hId     = typeof h === 'object' ? h?.id : null;
        const hNombre = obtenerNombrePersonajeValor(h).toLowerCase();

        // Preferir comparación por ID único cuando ambos lados lo tienen
        if (entradaId && hId) return entradaId === hId;

        // Fallback: comparar por nombre (compatibilidad con harams legacy)
        return hNombre === entradaNombre;
    });
}

function guardarUsuarioSeguro(senderJid, updater) {
    const usuarios = cargarUsuarios();
    const u = asegurarUsuario(usuarios, senderJid);
    updater(u, usuarios);
    usuarios[senderJid] = u;
    guardarUsuarios(usuarios);
    return { usuarios, u };
}

function extraerNombreCitado(msg) {
    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    const quoted = ctx?.quotedMessage;
    const texto = quoted?.conversation
        || quoted?.extendedTextMessage?.text
        || quoted?.imageMessage?.caption
        || quoted?.videoMessage?.caption
        || '';
    if (!texto) return null;
    // SEGURIDAD: solo aceptar mensajes que son resultados de roll (#rw)
    // El formato incluye "*Nombre »*" y la instrucción "#claim"
    const esRoll = texto.includes('Nombre »') && (texto.includes('#claim') || texto.includes('#c'));
    if (!esRoll) return null;
    return texto.match(/\*Nombre »\*\s*([^\n]+)/)?.[1]?.trim() || null;
}

function extraerSerieCitada(msg) {
    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    const quoted = ctx?.quotedMessage;
    const texto = quoted?.conversation
        || quoted?.extendedTextMessage?.text
        || quoted?.imageMessage?.caption
        || quoted?.videoMessage?.caption
        || '';
    return texto.match(/\*Serie »\*\s*([^\n]+)/)?.[1]?.trim() || null;
}

// ¿La carta citada es la del roll activo del grupo? La tarjeta muestra el nombre/serie ACORTADOS,
// así que se compara contra la versión corta; las tarjetas anteriores al cambio traen el nombre completo.
function cartaCitadaEsRollActivo(pendingNombre, lista, nombreCitado, serieCitada) {
    const citado = String(nombreCitado || '').toLowerCase();
    const activo = String(pendingNombre || '').toLowerCase();
    const coincideNombre = citado === activo || citado === nombreCorto(pendingNombre).toLowerCase();
    if (!coincideNombre) return false;
    if (!serieCitada) return true;   // tarjeta vieja (decía "Fuente »") o sin serie
    const rollPersonaje = lista.find(p => p.nombre.toLowerCase() === activo);
    if (!rollPersonaje) return true;
    return serieCitada.toLowerCase() === serieCorta(rollPersonaje.serie).toLowerCase();
}

function cargarUsuarioActualizado(senderJid) {
    const usuarios = cargarUsuarios();
    const u = asegurarUsuario(usuarios, senderJid);
    return { usuarios, u };
}

// ── Sistema de Rareza ───────────────────────────────────────────────────────
function getRareza(valor) {
    if (valor >= 1500) return { nombre: 'Legendario', emoji: '🌟', tier: 4 };
    if (valor >= 1000) return { nombre: 'Épico',      emoji: '💜', tier: 3 };
    if (valor >= 700)  return { nombre: 'Raro',       emoji: '💙', tier: 2 };
    return                    { nombre: 'Común',      emoji: '⬜', tier: 1 };
}

// Selección ponderada por rareza para el roll
function rollPonderado(lista) {
    const comun      = lista.filter(p => p.valor < 700);
    const raro       = lista.filter(p => p.valor >= 700  && p.valor < 1000);
    const epico      = lista.filter(p => p.valor >= 1000 && p.valor < 1500);
    const legendario = lista.filter(p => p.valor >= 1500);

    // Pesos: Común 50%, Raro 30%, Épico 15%, Legendario 5%
    const rand = Math.random() * 100;
    let pool;
    if (rand < 5  && legendario.length) pool = legendario;
    else if (rand < 20 && epico.length)      pool = epico;
    else if (rand < 50 && raro.length)       pool = raro;
    else if (comun.length)                   pool = comun;
    else                                     pool = lista;

    return pool[Math.floor(Math.random() * pool.length)];
}

// ── Tarjeta de #rw: solo una vista previa ──────────────────────────────────
// Nombre y serie acortados (ver gachaTexto.js) + lo necesario para reclamar.
// Puesto, último voto y la fuente completa están en #winfo.
// IMPORTANTE: #claim lee de esta tarjeta las líneas "*Nombre »*" y "*Serie »*" (ver extraerNombreCitado).
function formatCaption(p, groupId) {
    const estado = obtenerEstadoGrupo(p, groupId || 'dm');
    const valor = p.valor || 0;
    return [
        `❋ *Nombre »* ${nombreCorto(p.nombre)}`,
        `◆ *Serie »* ${serieCorta(p.serie)}`,
        `⚥ *Género »* ${generoTexto(p.genero)}`,
        `☆ *Valor »* ${valor.toLocaleString()}`,
        `⛁ *Precio »* ¥${(valor * CLAIM_COST_MULTIPLIER).toLocaleString()} Nexcoins`,
        `♡ *Estado »* ${estado}`,
        ``,
        `> _Cita y usa_ *#claim* _o_ *#c* _para reclamarlo_`,
    ].join('\n');
}

// Multiplicador: el costo de reclamar un personaje = personaje.valor × CLAIM_COST_MULTIPLIER
const CLAIM_COST_MULTIPLIER = 50;

// ── Importaciones lazy (evitar ciclos en require) ───────────────────────────
function getGrupoDB() { return require('./database').getGrupo; }
function getIsOwner()  { return require('./owners').isOwner; }

// ── Handler principal ──────────────────────────────────────────────────────
async function manejarMensajePersonajes(sock, msg) {
    const texto = (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').trim();
    if (!texto.startsWith('#')) return;

    const jid = msg.key.remoteJid;
    const senderJidRaw = (msg.key.participant || msg.key.remoteJid).replace(/:\d+@/, '@');
    const senderJid = resolverJid(senderJidRaw);
    const pushName = msg.pushName || senderJid.split('@')[0];
    const groupId = jid.endsWith('@g.us') ? jid : 'dm';

    const parts = texto.slice(1).trim().split(/\s+/);
    let cmd = parts[0]?.toLowerCase();
    const args = parts.slice(1);

    // Detectar sufijo numérico para paginación: #harem2 → cmd='harem', pagina=2
    const PAGINABLE_PERSONAJES = new Set(['harem', 'waifus', 'claims', 'slist', 'animelist', 'serielist', 'ainfo', 'serieinfo', 'animeinfo', 'coleccion', 'colección', 'catalog', 'catalogo', 'colec']);
    let _paginaP = 1;
    const _pmP = cmd?.match(/^(.+?)(\d+)$/);
    if (_pmP && PAGINABLE_PERSONAJES.has(_pmP[1])) {
        cmd = _pmP[1];
        _paginaP = Math.max(1, parseInt(_pmP[2]));
    }

    // Opciones de quoted para todas las respuestas del gacha
    const Q = { quoted: msg };

    // Verificar toggle de gacha usando el módulo centralizado de permisos.
    // verificarGacha devuelve null si está permitido, o un string con el
    // mensaje de bloqueo si el gacha está desactivado en este grupo.
    let modoNSFW = false;
    if (groupId !== 'dm') {
        const gData = getGrupoDB()(jid);
        modoNSFW = gData?.nsfw === true;
        const bloqueo = verificarGacha(cmd, gData, senderJid);
        if (bloqueo) return sock.sendMessage(jid, { text: bloqueo }, Q);
    }

    const lista = getPersonajes();
    const cooldownTiempo = 5 * 60 * 1000;
    const ahora = Date.now();
    const { usuarios, u } = getUsuarioPersonajes(senderJid);

    try {
    switch (cmd) {

        // 🎲 ROLL WAIFU
        case 'rw':
        case 'roll':
        case 'rollwaifu': {
            const ultimo = u.cooldowns.rw || 0;
            if (ahora - ultimo < cooldownTiempo) {
                const restante = cooldownTiempo - (ahora - ultimo);
                return sock.sendMessage(jid, {
                    text: `${WARN} Próximo roll en *${msToTime(restante)}*\n${barraCooldown(restante, cooldownTiempo)}`
                }, Q);
            }

            if (!lista.length) return sock.sendMessage(jid, { text: `${ERR} No hay personajes disponibles por ahora.` }, Q);

            const personaje = rollPonderado(lista);

            // Guardar cooldown (lastRoll ya no se usa para claim — la citación es obligatoria)
            guardarUsuarioSeguro(senderJid, (uGuardado) => {
                uGuardado.cooldowns.rw = ahora;
                uGuardado.lastRoll = null;
                uGuardado.lastRollTime = null;
                uGuardado.lastRollGroupId = null;
            });

            const caption = formatCaption(personaje, groupId);

            // Helper para fijar el roll activo en el grupo (fuente de verdad para #claim)
            const fijarRollActivo = () => {
                // Registrar en el Map en memoria — el claim siempre valida contra esto
                pendingGroupRolls.set(groupId, { nombre: personaje.nombre, rollerJid: senderJid, rollTime: ahora });
                _persistirRolls();
                // Auto-limpiar tras expiración para no acumular entradas obsoletas
                setTimeout(() => {
                    const cur = pendingGroupRolls.get(groupId);
                    if (cur && cur.rollTime === ahora) {
                        pendingGroupRolls.delete(groupId);
                        _persistirRolls();
                    }
                }, ROLL_EXPIRACION + 10_000);
            };

            // Intentar imagen local primero
            const imgPath = path.join(__dirname, 'img', personaje.imagen || '');
            if (personaje.imagen && fs.existsSync(imgPath)) {
                fijarRollActivo();
                return sock.sendMessage(jid, { image: fs.readFileSync(imgPath), caption }, Q);
            }

            // Intentar imagen por API (fallback escalonado)
            const imgResult = await buscarImagenPersonajeConFallback(personaje, modoNSFW);

            fijarRollActivo();

            return _enviarCartaConImagen(sock, jid, imgResult, caption, Q);
        }

        // 🎯 CLAIM
        case 'claim':
        case 'c':
        case 'reclamar': {
            // Releer usuario fresco para evitar race condition en claims simultáneos
            const { u: uFresco } = getUsuarioPersonajes(senderJid);
            const ultimoClaim = uFresco.cooldowns.claim || 0;
            if (ahora - ultimoClaim < CLAIM_COOLDOWN) {
                const restante = CLAIM_COOLDOWN - (ahora - ultimoClaim);
                return sock.sendMessage(jid, {
                    text: `${WARN} Ya tienes una carta, espera *${msToTime(restante)}* antes de reclamar otra.\n${barraCooldown(restante, CLAIM_COOLDOWN)}`
                }, Q);
            }

            // ── SIEMPRE requiere citar la carta del roll ─────────────────────
            // Esto evita el bug donde el lastRoll guardado de un roll anterior
            // interfiere al intentar reclamar el personaje de otro usuario.
            const nombreCitado = extraerNombreCitado(msg);
            if (!nombreCitado) {
                return sock.sendMessage(jid, {
                    text: `${INFO} Cita la carta del roll y luego escribe *#c*.\n\n_Usa *#rw* para rollear, cita el resultado y usa *#c*._`
                }, Q);
            }

            // ── Validar roll activo en el grupo ──────────────────────────────
            const pendingRoll = pendingGroupRolls.get(groupId);
            if (!pendingRoll) {
                return sock.sendMessage(jid, {
                    text: `${ERR} No hay ningún roll activo ahora mismo.\nUsa *#rw* para rollear un personaje.`
                }, Q);
            }
            if (!cartaCitadaEsRollActivo(pendingRoll.nombre, lista, nombreCitado, extraerSerieCitada(msg))) {
                return sock.sendMessage(jid, {
                    text: `${ERR} El roll activo es *${nombreCorto(pendingRoll.nombre)}*, no *${nombreCitado}*.\nCita la carta correcta o espera el próximo *#rw*.`
                }, Q);
            }
            if (ahora - pendingRoll.rollTime > ROLL_EXPIRACION) {
                pendingGroupRolls.delete(groupId);
                _persistirRolls();
                return sock.sendMessage(jid, {
                    text: `${WARN} *${nombreCitado}* ya no está disponible, se fue. Usa *#rw* para rollear otro.`
                }, Q);
            }

            // ── Protección de 10 segundos: el roller tiene prioridad ─────────
            if (senderJid !== pendingRoll.rollerJid && ahora - pendingRoll.rollTime < CLAIM_PRIORITY_WINDOW) {
                const esperaMs = CLAIM_PRIORITY_WINDOW - (ahora - pendingRoll.rollTime);
                const esperaS = Math.ceil(esperaMs / 1000);
                return sock.sendMessage(jid, {
                    text: `${WARN} Espera *${esperaS}s*, quien rolleó tiene prioridad.`
                }, Q);
            }

            // ── Buscar personaje en la lista (coincidencia exacta) ───────────
            const nombre = pendingRoll.nombre;   // nombre COMPLETO (la tarjeta muestra uno acortado)
            const personaje = lista.find(p =>
                p.nombre.toLowerCase() === nombre.toLowerCase()
            );
            if (!personaje) {
                return sock.sendMessage(jid, { text: `${ERR} Personaje *${nombre}* no encontrado en la base de datos.` }, Q);
            }

            // ── Verificar ownership ──────────────────────────────────────────
            const dueno = obtenerDuenoPersonajeGrupo(personaje, groupId);
            if (dueno && dueno !== senderJid) {
                return sock.sendMessage(jid, {
                    text: `${WARN} *${personaje.nombre}* ya fue reclamado en este grupo por \`${dueno.split('@')[0]}\`.\nUsa *#rw* para intentar con otro.`
                }, Q);
            }
            if (estaEnHarem(getHaremGrupo(uFresco, groupId), personaje) || estaEnHarem(uFresco.harem || [], personaje)) {
                return sock.sendMessage(jid, { text: `${WARN} Ya tienes a *${personaje.nombre}* en tu harem.` }, Q);
            }

            // ── Verificar coins ──────────────────────────────────────────────
            const costoReclamar = personaje.valor * CLAIM_COST_MULTIPLIER;
            if (uFresco.monedas < costoReclamar) {
                return sock.sendMessage(jid, {
                    text: `${ERR} Necesitas *${costoReclamar.toLocaleString()} coins* y tienes *${uFresco.monedas.toLocaleString()}*.\n_Gana coins con *#diario*, *#work* o *#crime*._`
                }, Q);
            }

            const nuevoBalance = uFresco.monedas - costoReclamar;

            // ── Transacción atómica ──────────────────────────────────────────
            guardarUsuarioSeguro(senderJid, (uGuardado) => {
                uGuardado.monedas -= costoReclamar;
                getHaremGrupo(uGuardado, groupId).push(normalizarPersonajeHarem(personaje));
                uGuardado.cooldowns.claim = ahora;
                // Limpiar lastRoll por compatibilidad (ya no se usa para claim)
                uGuardado.lastRoll = null;
                uGuardado.lastRollTime = null;
                uGuardado.lastRollGroupId = null;
            });

            // Limpiar roll activo del grupo
            pendingGroupRolls.delete(groupId);
            _persistirRolls();

            // Prioridad: mensaje del grupo → mensaje global → predeterminado
            const claimTemplate = (uFresco.claimMsgGrupo && uFresco.claimMsgGrupo[groupId])
                || uFresco.claimMsg
                || null;
            const claimMsg = claimTemplate
                ? claimTemplate
                    .replace(/\{nombre\}/g, personaje.nombre)
                    .replace(/\{usuario\}/g, pushName || senderJid.split('@')[0])
                : `${OK} *${personaje.nombre}* es tuya/tuyo!\n${FE} -${costoReclamar.toLocaleString()} coins · Saldo: *${nuevoBalance.toLocaleString()}*`;
            return sock.sendMessage(jid, { text: claimMsg }, Q);
        }

        // 🎴 VER HAREM
        case 'harem':
        case 'waifus':
        case 'claims': {
            const { paginar, piePagina } = require('./paginator');
            const mencionados = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            const objetivoJid = mencionados[0] || senderJid;
            const { u: objetivo } = getUsuarioPersonajes(objetivoJid);
            const harem = getHaremDisplay(objetivo, groupId);
            const nombreMostrar = objetivoJid === senderJid ? pushName : objetivoJid.split('@')[0];
            if (!harem || harem.length === 0) {
                return sock.sendMessage(jid, { text: objetivoJid === senderJid ? `${INFO} No tienes personajes... usa *#rw* para obtener uno.` : `${INFO} \`${nombreMostrar}\` no tiene personajes.` }, Q);
            }
            const grupoCount = getHaremGrupo(objetivo, groupId).length;
            const legacyCount = harem.length - grupoCount;
            const { items: pagItems, pag, totalPags, inicio } = paginar(harem, _paginaP, 20);
            let textoHarem = `${H(`Harem de ${nombreMostrar}`)}\n\n`;
            pagItems.forEach((p, i) => {
                const nombre = typeof p === 'string' ? p : p.nombre;
                const fav = typeof p === 'object' && p.favorito ? ' ✦' : '';
                const serie = typeof p === 'object' ? ` _(${p.serie || '?'})_` : '';
                textoHarem += `${inicio + i + 1}. *${nombre}*${fav}${serie}\n`;
            });
            textoHarem += `\n${FI} Total: *${harem.length}* personajes`;
            if (legacyCount > 0) textoHarem += ` _(${grupoCount} grupo · ${legacyCount} global)_`;
            textoHarem += piePagina(pag, totalPags, 'harem');
            await sock.sendMessage(jid, { text: textoHarem }, Q);
            break;
        }

        // 🗑️ ELIMINAR PERSONAJE
        case 'deletewaifu':
        case 'delwaifu':
        case 'delchar': {
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #delchar [nombre]` }, Q);
            const haremDel = getHaremGrupo(u, groupId);
            let idxDel = haremDel.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombre.toLowerCase());
            let delFromLegacy = false;
            if (idxDel === -1) {
                idxDel = (u.harem || []).findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombre.toLowerCase());
                delFromLegacy = true;
            }
            if (idxDel === -1) return sock.sendMessage(jid, { text: `${ERR} No tienes a *${nombre}* en tu harem.` }, Q);
            if (delFromLegacy) u.harem.splice(idxDel, 1);
            else haremDel.splice(idxDel, 1);
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, { text: `${OK} *${nombre}* fue eliminado de tu harem.` }, Q);
            break;
        }

        // 🎁 REGALAR PERSONAJE
        case 'givechar':
        case 'givewaifu':
        case 'regalar':
        case 'giveallharem': {
            // REGALAR_TODO
            const palabras = args.map(x => x.toLowerCase());
            const todo = palabras.includes('all') || palabras.includes('todo') ||
                String(msg.message.extendedTextMessage?.text || '').toLowerCase().startsWith('#giveallharem');
            if (todo) {
                const destino = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                    .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                    .filter(j => j && j.endsWith('@g.us') === false)[0];
                if (!destino) return sock.sendMessage(jid, { text: `${ERR} Uso: #regalar all @usuario` }, Q);
                if (destino === senderJid) return sock.sendMessage(jid, { text: `${ERR} No puedes regalarte tu propio harem.` }, Q);
                const mios = [...getHaremGrupo(u, groupId), ...(u.harem || [])];
                if (!mios.length) return sock.sendMessage(jid, { text: `${ERR} Tu harem está vacío.` }, Q);
                if (palabras.includes('confirmar') === false) {
                    return sock.sendMessage(jid, { text: `${INFO} Vas a regalar *${mios.length}* personajes y no se puede deshacer.\nEscribe: *#regalar all @usuario confirmar*` }, Q);
                }
                const otro = asegurarUsuario(usuarios, destino);
                const suyos = getHaremGrupo(otro, groupId);
                const repetidos = [];
                let dados = 0;
                for (const p of mios) {
                    if (estaEnHarem(suyos, obtenerNombrePersonajeValor(p))) repetidos.push(p);
                    else { suyos.push(p); dados++; }
                }
                u.haremGrupo[groupId] = repetidos;
                u.harem = [];
                usuarios[senderJid] = u;
                usuarios[destino] = otro;
                guardarUsuarios(usuarios);
                const aviso = repetidos.length ? `\n${repetidos.length} se quedaron contigo porque ya los tenía.` : '';
                await sock.sendMessage(jid, { text: `${OK} \`${pushName}\` regaló ${dados} personajes a \`${destino.split('@')[0]}\`${aviso}` }, Q);
                break;
            }
            const mencionados = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            if (!mencionados.length || !args.length) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: #givechar @usuario [nombre]` }, Q);
            }
            const objetivoJid = mencionados[0];
            const nombre = args.filter(a => !a.startsWith('@')).join(' ');
            const haremGive = getHaremGrupo(u, groupId);
            let idxGive = haremGive.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombre.toLowerCase());
            let giveFromLegacy = false;
            if (idxGive === -1) {
                idxGive = (u.harem || []).findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombre.toLowerCase());
                giveFromLegacy = true;
            }
            if (idxGive === -1) return sock.sendMessage(jid, { text: `${ERR} No tienes a *${nombre}* en tu harem.` }, Q);

            const personajeData = giveFromLegacy ? u.harem.splice(idxGive, 1)[0] : haremGive.splice(idxGive, 1)[0];
            const u2 = asegurarUsuario(usuarios, objetivoJid);
            const haremDestino = getHaremGrupo(u2, groupId);
            if (!estaEnHarem(haremDestino, obtenerNombrePersonajeValor(personajeData))) haremDestino.push(personajeData);
            usuarios[senderJid] = u;
            usuarios[objetivoJid] = u2;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, {
                text: `${OK} \`${pushName}\` regaló a *${nombre}* a \`${objetivoJid.split('@')[0]}\``
            }, Q);
            break;
        }

        // 💰 PONER A LA VENTA
        case 'sell':
        case 'vender': {
            const precio = parseInt(args[0]);
            const nombre = args.slice(1).join(' ');
            if (isNaN(precio) || precio <= 0 || !nombre) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: #sell [precio] [nombre]\nEjemplo: #sell 500 Rem` }, Q);
            }
            const haremSell = getHaremGrupo(u, groupId);
            let idxSell = haremSell.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombre.toLowerCase());
            let sellFromLegacy = false;
            if (idxSell === -1) {
                idxSell = (u.harem || []).findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombre.toLowerCase());
                sellFromLegacy = true;
            }
            if (idxSell === -1) return sock.sendMessage(jid, { text: `${ERR} No tienes a *${nombre}* en tu harem.` }, Q);
            const personajeData = sellFromLegacy ? u.harem.splice(idxSell, 1)[0] : haremSell.splice(idxSell, 1)[0];
            getVentasGrupo(u, groupId).push({ personaje: personajeData, precio, vendedor: senderJid });
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            const pNombre = typeof personajeData === 'string' ? personajeData : personajeData.nombre;
            await sock.sendMessage(jid, { text: `${OK} *${pNombre}* fue puesto a la venta por *${precio} coins*!\n\n_Usa *#haremshop* para ver la tienda y *#buyshop [n]* para comprarlo._` }, Q);
            break;
        }

        // ❌ RETIRAR DE VENTA
        case 'removesale':
        case 'removerventa': {
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #removesale [nombre]` }, Q);
            const ventasRemove = getVentasGrupo(u, groupId);
            if (!ventasRemove.length) return sock.sendMessage(jid, { text: `${ERR} No tienes personajes en venta en este grupo.` }, Q);
            const idx = ventasRemove.findIndex(v => (typeof v.personaje === 'string' ? v.personaje : v.personaje?.nombre)?.toLowerCase() === nombre.toLowerCase());
            if (idx === -1) return sock.sendMessage(jid, { text: `${ERR} No tienes *${nombre}* en venta.` }, Q);
            const venta = ventasRemove.splice(idx, 1)[0];
            const haremRv = getHaremGrupo(u, groupId);
            if (!estaEnHarem(haremRv, obtenerNombrePersonajeValor(venta.personaje))) haremRv.push(venta.personaje);
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, { text: `${OK} *${nombre}* fue retirado de la venta y devuelto a tu harem.` }, Q);
            break;
        }

        // 🏪 TIENDA DE PERSONAJES
        case 'haremshop':
        case 'tiendawaifus':
        case 'wshop': {
            const todos = cargarUsuarios();
            const ventas = [];
            for (const [uid, ud] of Object.entries(todos)) {
                const vg = ud.ventasGrupo?.[groupId] || [];
                for (const v of vg) {
                    ventas.push({ ...v, vendedorId: uid });
                }
            }
            if (!ventas.length) return sock.sendMessage(jid, { text: `${INFO} La tienda de personajes de este grupo está vacía.\n\n_Usa *#sell [precio] [nombre]* para vender tus personajes._` }, Q);

            const POR_PAGINA = 10;
            const pagina = Math.max(1, parseInt(args[0]) || 1);
            const totalPaginas = Math.ceil(ventas.length / POR_PAGINA);
            const paginaReal = Math.min(pagina, totalPaginas);
            const inicio = (paginaReal - 1) * POR_PAGINA;
            const ventasPagina = ventas.slice(inicio, inicio + POR_PAGINA);

            let texto = `${H('Tienda Waifus')}\n\n`;
            ventasPagina.forEach((v, i) => {
                const nombre = typeof v.personaje === 'string' ? v.personaje : v.personaje?.nombre || '?';
                const serie = typeof v.personaje === 'object' ? v.personaje.serie || '?' : '?';
                const vendedorId = v.vendedor || v.vendedorId;
                const vendedorData = vendedorId ? todos[vendedorId] : null;
                const vendedorNombre = vendedorData?.pushName || vendedorData?.nombre || (vendedorId ? vendedorId.split('@')[0] : '?');
                texto += `${inicio + i + 1}. *${nombre}* _(${serie})_\n   ${FE} *${v.precio} coins* — \`${vendedorNombre}\`\n\n`;
            });
            texto += `${FI} Página *${paginaReal}/${totalPaginas}* · Total: *${ventas.length}* personajes\n`;
            if (totalPaginas > 1) texto += `_Usa *#haremshop [página]* para navegar_\n`;
            texto += `\n_Usa *#buyshop [número]* para comprar_`;
            await sock.sendMessage(jid, { text: texto }, Q);
            break;
        }

        // 🔄 INTERCAMBIAR
        case 'trade':
        case 'intercambiar': {
            const mencionadosTrade = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            // Limpiar @mentions del texto de args para evitar que el número telefónico
            // quede pegado al nombre del personaje (ej: "Stephanie @521234...")
            const textoTrade = args.join(' ').replace(/@\S+/g, '').replace(/\s{2,}/g, ' ').trim();
            const partes = textoTrade.split('/').map(s => s.trim()).filter(Boolean);
            if (!mencionadosTrade.length || partes.length < 2 || !partes[0] || !partes[1]) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: #trade @usuario [tu personaje] / [personaje que quieres]\nEjemplo: #trade @amigo Rem / Nezuko\n\n_El usuario objetivo debe aceptar con *#accepttrade*._` }, Q);
            }
            const miNombreProp = partes[0];
            const suNombreProp = partes[1];
            const objetivoJidProp = mencionadosTrade[0];

            if (objetivoJidProp === senderJid) {
                return sock.sendMessage(jid, { text: `${ERR} No puedes hacer un intercambio contigo mismo.` }, Q);
            }

            // Verificar que el proponente tiene su personaje
            const buscarEnHaremTrade = (harem, nombre) => {
                const q = nombre.toLowerCase().trim();
                let idx = harem.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === q);
                if (idx !== -1) return idx;
                idx = harem.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase().startsWith(q));
                if (idx !== -1) return idx;
                if (q.length >= 3) idx = harem.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase().includes(q));
                return idx;
            };

            const miHaremProp = getHaremGrupo(u, groupId);
            let miIdxProp = buscarEnHaremTrade(miHaremProp, miNombreProp);
            let miNombreReal = miNombreProp;
            if (miIdxProp === -1) {
                const legIdx = buscarEnHaremTrade(u.harem || [], miNombreProp);
                if (legIdx !== -1) miNombreReal = (typeof (u.harem || [])[legIdx] === 'string' ? (u.harem || [])[legIdx] : (u.harem || [])[legIdx]?.nombre) || miNombreProp;
                if (legIdx === -1) return sock.sendMessage(jid, { text: `${ERR} No tienes a *${miNombreProp}* en tu harem.` }, Q);
            } else {
                miNombreReal = (typeof miHaremProp[miIdxProp] === 'string' ? miHaremProp[miIdxProp] : miHaremProp[miIdxProp]?.nombre) || miNombreProp;
            }

            // Verificar que el personaje ofrecido no está en venta
            const misVentas = getVentasGrupo(u, groupId);
            if (misVentas.some(v => (typeof v === 'string' ? v : v.nombre)?.toLowerCase() === miNombreReal.toLowerCase())) {
                return sock.sendMessage(jid, { text: `${ERR} *${miNombreReal}* está en venta. Retíralo del mercado antes de intercambiarlo.` }, Q);
            }

            // Verificar que el objetivo tiene su personaje
            const u2Prop = asegurarUsuario(usuarios, objetivoJidProp);
            const suHaremProp = getHaremGrupo(u2Prop, groupId);
            let suIdxProp = buscarEnHaremTrade(suHaremProp, suNombreProp);
            let suNombreReal = suNombreProp;
            if (suIdxProp === -1) {
                const legIdx2 = buscarEnHaremTrade(u2Prop.harem || [], suNombreProp);
                if (legIdx2 !== -1) suNombreReal = (typeof (u2Prop.harem || [])[legIdx2] === 'string' ? (u2Prop.harem || [])[legIdx2] : (u2Prop.harem || [])[legIdx2]?.nombre) || suNombreProp;
                if (legIdx2 === -1) return sock.sendMessage(jid, { text: `${ERR} \`${objetivoJidProp.split('@')[0]}\` no tiene a *${suNombreProp}* en su harem.` }, Q);
            } else {
                suNombreReal = (typeof suHaremProp[suIdxProp] === 'string' ? suHaremProp[suIdxProp] : suHaremProp[suIdxProp]?.nombre) || suNombreProp;
            }

            // Verificar que el personaje solicitado no está en venta del objetivo
            const suVentas = getVentasGrupo(u2Prop, groupId);
            if (suVentas.some(v => (typeof v === 'string' ? v : v.nombre)?.toLowerCase() === suNombreReal.toLowerCase())) {
                return sock.sendMessage(jid, { text: `${ERR} *${suNombreReal}* está en venta por \`${objetivoJidProp.split('@')[0]}\`. Cómpralo con #buychar.` }, Q);
            }

            // Cancelar trade anterior del proponente si existe
            for (const [k, v] of pendingTrades.entries()) {
                if (v.senderJid === senderJid && k.startsWith(groupId + ':')) {
                    pendingTrades.delete(k);
                }
            }

            const tradeKey = `${groupId}:${objetivoJidProp}`;
            pendingTrades.set(tradeKey, { senderJid, miNombre: miNombreReal, suNombre: suNombreReal, timestamp: Date.now() });

            await sock.sendMessage(jid, {
                text: `${H('Propuesta de intercambio')}\n\n` +
                      `${FC} \`${pushName}\` ofrece: *${miNombreReal}*\n` +
                      `${FA} Solicita a \`${objetivoJidProp.split('@')[0]}\`: *${suNombreReal}*\n\n` +
                      `_\`${objetivoJidProp.split('@')[0]}\`, usa *#accepttrade* para aceptar o *#canceltrade* para rechazar._\n` +
                      `_Expira en 3 minutos._`
            }, Q);
            break;
        }

        // ✅ ACEPTAR TRADE
        case 'accepttrade':
        case 'aceptartrade':
        case 'confirmtrade': {
            const tradeKeyAcept = `${groupId}:${senderJid}`;
            const trade = pendingTrades.get(tradeKeyAcept);
            if (!trade) {
                return sock.sendMessage(jid, { text: `${ERR} No tienes ninguna propuesta de intercambio pendiente.\n_El proponente debe enviarte un #trade primero._` }, Q);
            }
            if (Date.now() - trade.timestamp > TRADE_EXPIRA) {
                pendingTrades.delete(tradeKeyAcept);
                return sock.sendMessage(jid, { text: `${WARN} La propuesta de intercambio expiró (3 minutos). Pídele al otro usuario que la reenvíe.` }, Q);
            }

            const { senderJid: proposerJid, miNombre: propNombre, suNombre: acepNombre } = trade;

            const buscarEnHaremAcep = (harem, nombre) => {
                const q = nombre.toLowerCase().trim();
                let idx = harem.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === q);
                if (idx !== -1) return idx;
                idx = harem.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase().startsWith(q));
                if (idx !== -1) return idx;
                if (q.length >= 3) idx = harem.findIndex(h => (typeof h === 'string' ? h : h.nombre)?.toLowerCase().includes(q));
                return idx;
            };

            const usuariosAcep = cargarUsuarios();
            const uProposer = asegurarUsuario(usuariosAcep, proposerJid);
            const uAceptor  = asegurarUsuario(usuariosAcep, senderJid);

            const propHaremG = getHaremGrupo(uProposer, groupId);
            let propIdx = buscarEnHaremAcep(propHaremG, propNombre);
            let propFromLeg = false;
            if (propIdx === -1) { propIdx = buscarEnHaremAcep(uProposer.harem || [], propNombre); propFromLeg = true; }
            if (propIdx === -1) {
                pendingTrades.delete(tradeKeyAcept);
                return sock.sendMessage(jid, { text: `${ERR} El proponente ya no tiene a *${propNombre}*. Intercambio cancelado.` }, Q);
            }

            const acepHaremG = getHaremGrupo(uAceptor, groupId);
            let acepIdx = buscarEnHaremAcep(acepHaremG, acepNombre);
            let acepFromLeg = false;
            if (acepIdx === -1) { acepIdx = buscarEnHaremAcep(uAceptor.harem || [], acepNombre); acepFromLeg = true; }
            if (acepIdx === -1) {
                pendingTrades.delete(tradeKeyAcept);
                return sock.sendMessage(jid, { text: `${ERR} Ya no tienes a *${acepNombre}* en tu harem. Intercambio cancelado.` }, Q);
            }

            // Verificar duplicados
            if (estaEnHarem(propHaremG, acepNombre) || estaEnHarem(uProposer.harem || [], acepNombre)) {
                pendingTrades.delete(tradeKeyAcept);
                return sock.sendMessage(jid, { text: `${WARN} El proponente ya tiene a *${acepNombre}*. Intercambio cancelado.` }, Q);
            }
            if (estaEnHarem(acepHaremG, propNombre) || estaEnHarem(uAceptor.harem || [], propNombre)) {
                pendingTrades.delete(tradeKeyAcept);
                return sock.sendMessage(jid, { text: `${WARN} Ya tienes a *${propNombre}*. Intercambio cancelado.` }, Q);
            }

            // Ejecutar swap atómico
            const propData = propFromLeg ? uProposer.harem.splice(propIdx, 1)[0] : propHaremG.splice(propIdx, 1)[0];
            const acepData = acepFromLeg ? uAceptor.harem.splice(acepIdx, 1)[0] : acepHaremG.splice(acepIdx, 1)[0];
            getHaremGrupo(uProposer, groupId).push(acepData);
            getHaremGrupo(uAceptor, groupId).push(propData);
            usuariosAcep[proposerJid] = uProposer;
            usuariosAcep[senderJid]   = uAceptor;
            guardarUsuarios(usuariosAcep);
            pendingTrades.delete(tradeKeyAcept);

            await sock.sendMessage(jid, {
                text: `${OK} *Intercambio completado*\n\n` +
                      `${FC} \`${proposerJid.split('@')[0]}\` dio *${propNombre}* y recibió *${acepNombre}*\n` +
                      `${FC} \`${senderJid.split('@')[0]}\` dio *${acepNombre}* y recibió *${propNombre}*`
            }, Q);
            break;
        }

        // ❌ CANCELAR TRADE
        case 'canceltrade':
        case 'cancelartrade':
        case 'rejecttrade':
        case 'rechazartrade': {
            // El objetivo puede cancelar la propuesta que le hicieron
            const tradeKeyCanc = `${groupId}:${senderJid}`;
            if (pendingTrades.has(tradeKeyCanc)) {
                const tradeCanc = pendingTrades.get(tradeKeyCanc);
                pendingTrades.delete(tradeKeyCanc);
                return sock.sendMessage(jid, {
                    text: `${ERR} Propuesta de intercambio rechazada.\n_\`${tradeCanc.senderJid.split('@')[0]}\` ofreció *${tradeCanc.miNombre}* por *${tradeCanc.suNombre}*._`
                }, Q);
            }
            // El proponente puede cancelar su propia propuesta
            let canceledKey = null;
            for (const [k, v] of pendingTrades.entries()) {
                if (v.senderJid === senderJid && k.startsWith(groupId + ':')) { canceledKey = k; break; }
            }
            if (canceledKey) {
                pendingTrades.delete(canceledKey);
                return sock.sendMessage(jid, { text: `${ERR} Tu propuesta de intercambio fue cancelada.` }, Q);
            }
            return sock.sendMessage(jid, { text: `${INFO} No tienes ninguna propuesta de intercambio activa.` }, Q);
        }

        // 📊 GACHA INFO
        case 'gachainfo':
        case 'ginfo':
        case 'infogacha': {
            const todosGacha = cargarUsuarios();
            const enVenta = Object.values(todosGacha).reduce((acc, ud) => acc + (ud.ventasGrupo?.[groupId]?.length || 0), 0);
            const miHaremInfo = getHaremDisplay(u, groupId);
            const grupoInfoCount = getHaremGrupo(u, groupId).length;
            const legacyInfoCount = miHaremInfo.length - grupoInfoCount;
            const totalStr = legacyInfoCount > 0
                ? `*${miHaremInfo.length}* (${grupoInfoCount} grupo · ${legacyInfoCount} global)`
                : `*${miHaremInfo.length}*`;
            await sock.sendMessage(jid, {
                text: `${H('Gacha Info')}\n\n` +
                      `${F} Personajes en el bot: *${lista.length}*\n` +
                      `${FE} Tus monedas: *${u.monedas}*\n` +
                      `${FI} Tu harem: ${totalStr} personajes\n` +
                      `${F} En tienda (grupo): *${enVenta}*\n` +
                      `${WARN} Roll cooldown: ${ahora - (u.cooldowns.rw || 0) < cooldownTiempo ? msToTime(cooldownTiempo - (ahora - (u.cooldowns.rw || 0))) : '¡Listo!'}`
            }, Q);
            break;
        }

        // 🖼️ VER IMAGEN DE PERSONAJE
        case 'charimage':
        case 'waifuimage':
        case 'cimage':
        case 'wimage': {
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #charimage [nombre]` }, Q);
            // BUG 3 FIX: intentar coincidencia exacta primero para evitar confusiones
            // (ej: buscar "Ino" no debería devolver "Hinata" ni "Rem")
            const personaje = lista.find(p => p.nombre.toLowerCase() === nombre.toLowerCase())
                           || lista.find(p => p.nombre.toLowerCase().includes(nombre.toLowerCase()));
            if (!personaje) return sock.sendMessage(jid, { text: `${ERR} Personaje *${nombre}* no encontrado` }, Q);

            const imgPath = path.join(__dirname, 'img', personaje.imagen || '');
            if (personaje.imagen && fs.existsSync(imgPath)) {
                return sock.sendMessage(jid, { image: fs.readFileSync(imgPath), caption: `◈ *${personaje.nombre}* — ${personaje.serie}` }, Q);
            }

            await sock.sendMessage(jid, { text: `${INFO} Buscando imagen de *${personaje.nombre}*...` }, Q);
            const imgResult2 = await buscarImagenPersonajeConFallback(personaje, modoNSFW);
            if (imgResult2?.buffer) return sock.sendMessage(jid, { image: imgResult2.buffer, caption: `◈ *${personaje.nombre}* — ${personaje.serie}` }, Q);
            if (imgResult2?.url)    return sock.sendMessage(jid, { image: { url: imgResult2.url }, caption: `◈ *${personaje.nombre}* — ${personaje.serie}` }, Q);
            await sock.sendMessage(jid, { text: `${ERR} No encontré imagen para *${personaje.nombre}*` }, Q);
            break;
        }

        // ℹ️ INFO DE PERSONAJE
        case 'charinfo':
        case 'winfo':
        case 'waifuinfo': {
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #charinfo [nombre]` }, Q);
            // BUG 3 FIX: coincidencia exacta primero, luego parcial como fallback de búsqueda
            const personaje = lista.find(p => p.nombre.toLowerCase() === nombre.toLowerCase())
                           || lista.find(p => p.nombre.toLowerCase().includes(nombre.toLowerCase()));
            if (!personaje) return sock.sendMessage(jid, { text: `${ERR} Personaje *${nombre}* no encontrado` }, Q);
            const duenoJid = obtenerDuenoPersonajeGrupo(personaje, groupId);
            let duenoTxt = 'Nadie';
            if (duenoJid) {
                const todosCI = cargarUsuarios();
                const ud = todosCI[duenoJid];
                const nombreDueno = ud?.pushName || ud?.nombre || duenoJid.split('@')[0];
                duenoTxt = `\`${duenoJid.split('@')[0]}\` (${nombreDueno})`;
            }
            const precioInfo = (personaje.valor * CLAIM_COST_MULTIPLIER).toLocaleString();
            // Mismos datos que muestra #rw (valor, puesto global y último voto) para que
            // #winfo sea una versión completa de la ficha del personaje.
            const sortedInfo = [...lista].sort((a, b) => (b.valor || 0) - (a.valor || 0));
            const puestoInfo = sortedInfo.findIndex(x => x.nombre === personaje.nombre) + 1;
            const puestoInfoStr = puestoInfo > 0 ? `#${puestoInfo}` : '—';
            const ultimoVotoInfoStr = _tiempoRelativo(personaje.ultimoVotoTs || 0);
            const captionInfo = `${F} *Nombre »* ${nombreCorto(personaje.nombre, 42)}\n⚥ *Género »* ${generoTexto(personaje.genero)}\n☆ *Valor »* ${(personaje.valor || 0).toLocaleString()}\n⛁ *Precio »* ¥${precioInfo} Nexcoins\n${OK} *Estado »* ${duenoJid ? 'Reclamado' : 'Libre'}\n${F} *Fuente »* ${cortarEnPalabra(String(personaje.serie || '—'), 110)}${duenoTxt ? `\n${FC} *Dueño »* ${duenoTxt}` : ''}\n❖ *Puesto »* ${puestoInfoStr}\n✗ *Último voto »* ${ultimoVotoInfoStr}`;
            const mentions = [];

            // Intentar imagen local primero
            const imgPath = path.join(__dirname, 'img', personaje.imagen || '');
            if (personaje.imagen && fs.existsSync(imgPath)) {
                return sock.sendMessage(jid, { image: fs.readFileSync(imgPath), caption: captionInfo, mentions }, Q);
            }
            // Buscar imagen via API (fallback escalonado)
            const imgResult3 = await buscarImagenPersonajeConFallback(personaje, modoNSFW);
            await _enviarCartaConImagen(sock, jid, imgResult3, captionInfo, Q, { mentions });
            break;
        }

        // 🏆 TOP PERSONAJES POR VALOR
        case 'waifusboard':
        case 'waifustop':
        case 'topwaifus':
        case 'wtop': {
            const top = [...lista].sort((a, b) => (b.valor || 0) - (a.valor || 0)).slice(0, 15);
            let texto = `${H('Top Personajes')}\n\n`;
            top.forEach((p, i) => {
                const genIco = p.genero?.toLowerCase() === 'mujer' ? '♀' : p.genero?.toLowerCase() === 'hombre' ? '♂' : '⚧';
                const { nombre: rNombre } = getRareza(p.valor);
                texto += `${i + 1}. ◈ *${p.nombre}* ⚥ _(${p.serie})_ — ✦ ${p.valor} | ${(p.valor * CLAIM_COST_MULTIPLIER).toLocaleString()} coins\n`;
            });
            await sock.sendMessage(jid, { text: texto }, Q);
            break;
        }

        // 🏪 COMPRAR DESDE HAREMSHOP POR NÚMERO
        case 'buyshop':
        case 'comprarshop':
        case 'bshop':
        case 'buychar':
        case 'buyc': {
            const num = parseInt(args[0]);
            if (!args[0] || isNaN(num) || num < 1) {
                return sock.sendMessage(jid, {
                    text: `${ERR} Uso: *#buyshop [número]*\n\nEjemplo: \`#buyshop 3\` para comprar el personaje #3 del *#haremshop*.`
                }, Q);
            }
            const todosShop = cargarUsuarios();
            const ventasShop = [];
            for (const [uid, ud] of Object.entries(todosShop)) {
                const vg = ud.ventasGrupo?.[groupId] || [];
                for (const v of vg) {
                    ventasShop.push({ ...v, vendedorId: uid });
                }
            }
            if (!ventasShop.length) {
                return sock.sendMessage(jid, { text: `${INFO} La tienda de personajes de este grupo está vacía actualmente.` }, Q);
            }
            if (num > ventasShop.length) {
                return sock.sendMessage(jid, {
                    text: `${ERR} Solo hay *${ventasShop.length}* personaje(s) en la tienda. Usa *#haremshop* para ver la lista.`
                }, Q);
            }
            const entrada = ventasShop[num - 1];
            const nombreCompra = typeof entrada.personaje === 'string' ? entrada.personaje : entrada.personaje?.nombre;
            const vendedorId = entrada.vendedorId;

            if (vendedorId === senderJid) {
                return sock.sendMessage(jid, { text: `${ERR} No puedes comprarte tu propio personaje.` }, Q);
            }
            // Pasar el objeto de la lista si existe para comparación por ID
            const personajeCompraObj = lista.find(p => p.nombre.toLowerCase() === (nombreCompra || '').toLowerCase()) || nombreCompra;
            if (estaEnHarem(getHaremGrupo(u, groupId), personajeCompraObj) || estaEnHarem(u.harem || [], personajeCompraObj)) {
                return sock.sendMessage(jid, { text: `${WARN} Ya tienes a *${nombreCompra}* en tu harem.` }, Q);
            }
            if (u.monedas < entrada.precio) {
                return sock.sendMessage(jid, {
                    text: `${ERR} Necesitas *${entrada.precio.toLocaleString()} coins* para comprar a *${nombreCompra}*.\n${FE} Tienes: *${u.monedas.toLocaleString()} coins*\n_Gana coins con *#diario*, *#work* o *#crime*._`
                }, Q);
            }

            // Transacción: descontar al comprador, acreditar al vendedor, remover de ventas
            const usuariosT = cargarUsuarios();
            const comprador = asegurarUsuario(usuariosT, senderJid);
            const vendedor  = asegurarUsuario(usuariosT, vendedorId);

            // Verificar que el personaje sigue en venta (race condition)
            const ventasVendedor = getVentasGrupo(vendedor, groupId);
            const idxVenta = ventasVendedor.findIndex(v => {
                const n = typeof v.personaje === 'string' ? v.personaje : v.personaje?.nombre;
                return n?.toLowerCase() === nombreCompra?.toLowerCase();
            });
            if (idxVenta === -1) {
                return sock.sendMessage(jid, { text: `${WARN} *${nombreCompra}* ya fue comprado por alguien más.` }, Q);
            }

            const ventaReal = ventasVendedor.splice(idxVenta, 1)[0];
            comprador.monedas -= entrada.precio;
            vendedor.monedas  = (vendedor.monedas || 0) + entrada.precio;
            const haremComprador = getHaremGrupo(comprador, groupId);
            haremComprador.push(normalizarPersonajeHarem(typeof ventaReal.personaje === 'string'
                ? lista.find(p => p.nombre.toLowerCase() === ventaReal.personaje.toLowerCase()) || { nombre: ventaReal.personaje, valor: 0, serie: '?' }
                : ventaReal.personaje));

            usuariosT[senderJid]  = comprador;
            usuariosT[vendedorId] = vendedor;
            guardarUsuarios(usuariosT);

            const personajeDataB = lista.find(p => p.nombre.toLowerCase() === nombreCompra?.toLowerCase());
            const vendedorNombre = vendedor.pushName || vendedor.nombre || vendedorId.split('@')[0];

            return sock.sendMessage(jid, {
                text: `${OK} *Compra exitosa*\n\n${F} *${nombreCompra}*\n${FS} ${personajeDataB?.serie || '?'}\n\n${FE} Pagaste: *${entrada.precio.toLocaleString()} coins* a \`${vendedorNombre}\`\n${FE} Te quedan: *${comprador.monedas.toLocaleString()} coins*`
            }, Q);
        }

        // ❤️ TOP FAVORITOS
        case 'favoritetop':
        case 'favtop': {
            const nombreFav = args.join(' ').trim();
            if (nombreFav) {
                // BUG 3 FIX: coincidencia exacta primero, luego parcial como fallback
                const personaje = lista.find(p => p.nombre.toLowerCase() === nombreFav.toLowerCase())
                               || lista.find(p => p.nombre.toLowerCase().includes(nombreFav.toLowerCase()));
                if (!personaje) return sock.sendMessage(jid, { text: `${ERR} Personaje *${nombreFav}* no encontrado.` }, Q);
                u.favorito = personaje.nombre;
                usuarios[senderJid] = u;
                guardarUsuarios(usuarios);
                return sock.sendMessage(jid, { text: `${OK} Tu personaje favorito ahora es *${personaje.nombre}*.` }, Q);
            }
            const todos = cargarUsuarios();
            const conteo = {};
            for (const ud of Object.values(todos)) {
                if (ud.favorito) conteo[ud.favorito] = (conteo[ud.favorito] || 0) + 1;
            }
            const top = Object.entries(conteo).sort((a, b) => b[1] - a[1]).slice(0, 10);
            if (!top.length) return sock.sendMessage(jid, { text: `${ERR} Nadie ha establecido un favorito aún.` }, Q);
            let texto = `${H('Top Favoritos')}\n\n`;
            top.forEach(([nombre, votos], i) => {
                texto += `${i + 1}. *${nombre}* — ✦ ${votos} votos\n`;
            });
            await sock.sendMessage(jid, { text: texto }, Q);
            break;
        }

        // 📺 INFO DE SERIE
        case 'serieinfo':
        case 'ainfo':
        case 'animeinfo': {
            const { paginar } = require('./paginator');
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #ainfo [nombre de la serie]` }, Q);
            const personajesSerie = lista.filter(p => p.serie.toLowerCase().includes(nombre.toLowerCase()));
            if (!personajesSerie.length) return sock.sendMessage(jid, { text: `${ERR} No se encontraron personajes de *${nombre}*` }, Q);
            const serie = personajesSerie[0].serie;
            const POR_PAG = 25;
            const { items: pagPersonajes, pag, totalPags } = paginar(personajesSerie, _paginaP, POR_PAG);

            // Contar reclamados en este grupo
            const totalPersonajes = personajesSerie.length;
            const reclamados = personajesSerie.filter(p => obtenerDuenoPersonajeGrupo(p, groupId)).length;
            const pctRec = totalPersonajes > 0 ? Math.round((reclamados / totalPersonajes) * 100) : 0;

            let texto = `${H('Serie Info')}\n\n`;
            texto += `✦ *Nombre:* <${serie}>\n\n`;
            texto += `□ *Personajes »* ${totalPersonajes}\n`;
            texto += `♡ *Reclamados »* ${reclamados}/${totalPersonajes} (${pctRec}%)\n`;
            texto += `□ *Lista de personajes:*\n`;

            let listaTexto = '\n';
            pagPersonajes.forEach(p => {
                const estado = obtenerDuenoPersonajeGrupo(p, groupId) ? 'Reclamado' : 'Libre';
                listaTexto += `» ${p.nombre} (${p.valor}) • ${estado}.\n`;
            });
            texto += listaTexto;

            // Pie de página de navegación
            if (totalPags > 1) {
                texto += `\n> • Página ${pag}/${totalPags}`;
                if (pag > 1)         texto += `  ← #${cmd}${pag - 1} ${nombre}`;
                if (pag < totalPags) texto += `  #${cmd}${pag + 1} ${nombre} →`;
            }

            // En la página 1, buscar portada de la serie
            if (pag === 1) {
                const portada = await buscarImagenSerie(serie).catch(() => null);
                if (portada?.imgUrl) {
                    await sock.sendMessage(jid, { image: { url: portada.imgUrl }, caption: texto }, Q);
                } else {
                    await sock.sendMessage(jid, { text: texto }, Q);
                }
            } else {
                await sock.sendMessage(jid, { text: texto }, Q);
            }
            break;
        }

        // 📋 LISTA DE SERIES
        case 'serielist':
        case 'slist':
        case 'animelist': {
            const { paginar } = require('./paginator');
            const series = [...new Set(lista.map(p => p.serie))].sort();
            const { items: seriesPag, pag, totalPags } = paginar(series, _paginaP, 20);
            let texto = `${H('Lista de Series')}\n\n`;
            texto += `□ *Lista de series* (${series.length}):\n\n`;
            seriesPag.forEach(s => {
                const count = lista.filter(p => p.serie === s).length;
                texto += `» ${s} (${count})\n`;
            });
            if (totalPags > 1) {
                texto += `\n> • Página ${pag}/${totalPags}`;
                if (pag > 1)         texto += `  ← #slist${pag - 1}`;
                if (pag < totalPags) texto += `  #slist${pag + 1} →`;
            }
            await sock.sendMessage(jid, { text: texto }, Q);
            break;
        }

        // 📚 CATÁLOGO DE SERIE — muestra cuántos personajes de una serie tiene el usuario
        case 'coleccion':
        case 'colección':
        case 'catalog':
        case 'catalogo':
        case 'colec': {
            const { paginar, piePagina } = require('./paginator');
            const nombreSerie = args.filter(a => !a.startsWith('@')).join(' ').trim();
            if (!nombreSerie) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: *#coleccion [nombre de la serie]*\nEjemplo: \`#coleccion Sword Art Online\`` }, Q);
            }
            const personajesSerie = lista.filter(p =>
                p.serie.toLowerCase().includes(nombreSerie.toLowerCase())
            );
            if (!personajesSerie.length) {
                return sock.sendMessage(jid, { text: `${ERR} No se encontraron personajes de *${nombreSerie}*.\n\n_Usa *#serielist* para ver todas las series disponibles._` }, Q);
            }
            const serieCanonica = personajesSerie[0].serie;
            const haremUsuario  = getHaremGrupo(u, groupId);
            const nombresHarem  = new Set([
                ...haremUsuario.map(p => p.nombre.toLowerCase()),
                ...(u.harem || []).map(p => p.nombre.toLowerCase())
            ]);
            const tieneCount = personajesSerie.filter(p => nombresHarem.has(p.nombre.toLowerCase())).length;
            const total      = personajesSerie.length;
            const porcentaje = Math.round((tieneCount / total) * 100);

            const POR_PAG = 20;
            const { items, pag, totalPags, inicio } = paginar(personajesSerie, _paginaP, POR_PAG);

            let texto = `${H('Colección')}\n\n`;
            texto += `${FS} *${serieCanonica}*\n`;
            texto += `${FC} \`${senderJid.split('@')[0]}\`\n`;
            texto += `${FI} Progreso: *${tieneCount}/${total}* (${porcentaje}%)\n`;
            const barLen = 15;
            const filled = Math.round((tieneCount / total) * barLen);
            texto += `[${'▰'.repeat(filled)}${'░'.repeat(barLen - filled)}]\n\n`;

            items.forEach((p, idx) => {
                const tiene = nombresHarem.has(p.nombre.toLowerCase());
                texto += `${tiene ? OK : ERR} *${p.nombre}*\n`;
            });

            if (tieneCount === total) texto += `\n◈ *Coleccion completa*`;
            else texto += `\n_Faltan *${total - tieneCount}* personaje(s)_`;

            texto += piePagina(pag, totalPags, `coleccion ${nombreSerie}`);
            await sock.sendMessage(jid, { text: texto }, Q);
            break;
        }

        // 🗳️ VOTAR POR PERSONAJE
        case 'vote':
        case 'votar': {
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #vote [nombre]` }, Q);
            const data = JSON.parse(fs.readFileSync(personajesPath));
            // BUG 3 FIX: coincidencia exacta primero, luego parcial como fallback
            const personaje = data.personajes.find(p => p.nombre.toLowerCase() === nombre.toLowerCase())
                           || data.personajes.find(p => p.nombre.toLowerCase().includes(nombre.toLowerCase()));
            if (!personaje) return sock.sendMessage(jid, { text: `${ERR} Personaje *${nombre}* no encontrado` }, Q);
            if (!u.votosPersonaje) u.votosPersonaje = {};
            const ultimoVoto = u.votosPersonaje[personaje.nombre] || 0;
            if (ahora - ultimoVoto < 24 * 60 * 60 * 1000) {
                return sock.sendMessage(jid, { text: `${WARN} Ya votaste por *${personaje.nombre}* hoy. Vuelve mañana.` }, Q);
            }
            personaje.valor = (personaje.valor || 0) + 10;
            personaje.ultimoVotoTs = ahora;
            u.votosPersonaje[personaje.nombre] = ahora;
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            guardarJSON(personajesPath, data);
            invalidarCache();
            await sock.sendMessage(jid, { text: `${OK} Votaste por *${personaje.nombre}*. Su valor aumentó a *${personaje.valor.toLocaleString()}* ☆` }, Q);
            break;
        }

        // 💬 SETEAR MENSAJE DE CLAIM (global — todos los grupos)
        case 'setclaimmsg':
        case 'setclaim': {
            const mensaje = args.join(' ');
            if (!mensaje) return sock.sendMessage(jid, { text: `${ERR} Uso: #setclaim [mensaje]\nUsa *{nombre}* para el personaje y *{usuario}* para tu nombre` }, Q);
            u.claimMsg = mensaje;
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, { text: `${OK} Mensaje de claim global establecido:\n_${mensaje}_` }, Q);
            break;
        }

        // 🔄 RESETEAR MENSAJE DE CLAIM (global)
        case 'delclaimmsg': {
            u.claimMsg = null;
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, { text: `${OK} Mensaje de claim global restablecido al predeterminado.` }, Q);
            break;
        }

        // 💬 SETEAR MENSAJE DE CLAIM PARA ESTE GRUPO
        case 'setmessageclaim':
        case 'setgroupclaim': {
            const mensaje = args.join(' ');
            if (!mensaje) {
                const actual = u.claimMsgGrupo?.[groupId];
                const ayuda =
                    `${ERR} Uso: *#setmessageclaim* [mensaje]\n\n` +
                    `Placeholders disponibles:\n` +
                    `  *{usuario}* — tu nombre\n` +
                    `  *{nombre}*  — nombre del personaje\n\n` +
                    `Ejemplo:\n_¡{usuario} ha reclamado a {nombre}!_\n\n` +
                    (actual ? `Mensaje actual en este grupo:\n_${actual}_` : `No tienes mensaje personalizado en este grupo.`);
                return sock.sendMessage(jid, { text: ayuda }, Q);
            }
            if (!u.claimMsgGrupo) u.claimMsgGrupo = {};
            u.claimMsgGrupo[groupId] = mensaje;
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, {
                text: `${OK} Mensaje de claim para *este grupo* establecido:\n_${mensaje}_\n\n💡 Usa *#delmessageclaim* para quitarlo.`
            }, Q);
            break;
        }

        // 🔄 RESETEAR MENSAJE DE CLAIM DE ESTE GRUPO
        case 'delmessageclaim':
        case 'delgroupclaim': {
            if (!u.claimMsgGrupo?.[groupId]) {
                return sock.sendMessage(jid, { text: `${INFO} No tienes mensaje personalizado en este grupo.` }, Q);
            }
            delete u.claimMsgGrupo[groupId];
            usuarios[senderJid] = u;
            guardarUsuarios(usuarios);
            await sock.sendMessage(jid, { text: `${OK} Mensaje de claim de este grupo eliminado. Se usará el predeterminado.` }, Q);
            break;
        }

        // 🎬 VIDEO DE PERSONAJE
        case 'charvideo':
        case 'waifuvideo':
        case 'cvideo':
        case 'wvideo': {
            const nombre = args.join(' ');
            if (!nombre) return sock.sendMessage(jid, { text: `${ERR} Uso: #charvideo [nombre]` }, Q);
            // BUG 3 FIX: coincidencia exacta primero, luego parcial como fallback
            const personaje = lista.find(p => p.nombre.toLowerCase() === nombre.toLowerCase())
                           || lista.find(p => p.nombre.toLowerCase().includes(nombre.toLowerCase()));
            if (!personaje) return sock.sendMessage(jid, { text: `${ERR} Personaje *${nombre}* no encontrado` }, Q);

            await sock.sendMessage(jid, { text: `${INFO} Buscando video/gif de *${personaje.nombre}*...` }, Q);
            const mediaUrl = await buscarVideoPersonaje(personaje.tag);
            if (!mediaUrl) {
                return sock.sendMessage(jid, {
                    text: `${ERR} No encontré video/gif para *${personaje.nombre}* (${personaje.serie}).`
                }, Q);
            }
            const captionVideo = `◈ *${personaje.nombre}*\n${FS} Serie: ${personaje.serie}`;
            const esVideoNativo = /\.(mp4|webm)$/i.test(mediaUrl);
            if (esVideoNativo) {
                // Videos MP4/WebM: enviar como video con reproducción de gif
                await sock.sendMessage(jid, { video: { url: mediaUrl }, caption: captionVideo, gifPlayback: true }, Q);
            } else {
                // GIFs: WhatsApp requiere tipo image con gifPlayback:true para reproducirlos correctamente
                // Enviar como video causa que lleguen borrosos o sin reproducción automática
                await sock.sendMessage(jid, { image: { url: mediaUrl }, caption: captionVideo, gifPlayback: true }, Q)
                    .catch(async () => {
                        // Si gifPlayback falla, enviar como imagen estática
                        await sock.sendMessage(jid, { image: { url: mediaUrl }, caption: captionVideo }, Q);
                    });
            }
            break;
        }
        // 🆕 ADDCHAR — Owner: agrega personaje al harem de un usuario
        case 'addchar':
        case 'addwaifu':
        case 'darharem': {
            const { isOwner: isOwnerAdd } = require('./owners');
            if (!isOwnerAdd(senderJid)) {
                return sock.sendMessage(jid, { text: `${ERR} Solo los owners pueden usar este comando.` }, Q);
            }
            const mencionadosAdd = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            if (!mencionadosAdd.length) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: *#addchar [nombre del personaje] @usuario*` }, Q);
            }
            const targetAddJid = mencionadosAdd[0];
            // Eliminar el @número del mention para que no quede como parte del nombre
            const charNombreAdd = args.filter(a => !a.startsWith('@')).join(' ').trim();
            if (!charNombreAdd) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: *#addchar [nombre del personaje] @usuario*` }, Q);
            }
            const personajeAdd = lista.find(p => p.nombre.toLowerCase() === charNombreAdd.toLowerCase())
                              || lista.find(p => p.nombre.toLowerCase().includes(charNombreAdd.toLowerCase()));
            if (!personajeAdd) {
                return sock.sendMessage(jid, { text: `${ERR} Personaje *${charNombreAdd}* no encontrado en la lista del bot.` }, Q);
            }
            const usuariosAdd = cargarUsuarios();
            const uAdd = asegurarUsuario(usuariosAdd, targetAddJid);
            const haremAddG = getHaremGrupo(uAdd, groupId);
            const yaTiene = estaEnHarem(haremAddG, personajeAdd.nombre) || estaEnHarem(uAdd.harem || [], personajeAdd.nombre);
            if (yaTiene) {
                return sock.sendMessage(jid, {
                    text: `${WARN} \`${targetAddJid.split('@')[0]}\` ya tiene a *${personajeAdd.nombre}* en su harem.`
                }, Q);
            }
            haremAddG.push({ nombre: personajeAdd.nombre, id: personajeAdd.id || null, serie: personajeAdd.serie, tag: personajeAdd.tag, valor: personajeAdd.valor });
            usuariosAdd[targetAddJid] = uAdd;
            guardarUsuarios(usuariosAdd);
            await sock.sendMessage(jid, {
                text: `${OK} *${personajeAdd.nombre}* (_${personajeAdd.serie}_) fue agregado al harem de \`${targetAddJid.split('@')[0]}\`.`
            }, Q);
            break;
        }

        // ➖ REMOVECHAR — Owner: quita un personaje específico del harem de un usuario
        case 'removechar':
        case 'quitarchar':
        case 'delchar': {
            const { isOwner: isOwnerRC } = require('./owners');
            if (!isOwnerRC(senderJid)) {
                return sock.sendMessage(jid, { text: `${ERR} Solo los owners pueden usar este comando.` }, Q);
            }
            const mencionadosRC = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            if (!mencionadosRC.length) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: *#removechar [nombre del personaje] @usuario*` }, Q);
            }
            const targetRC = mencionadosRC[0];
            const charNombreRC = args.filter(a => !a.startsWith('@')).join(' ').trim();
            if (!charNombreRC) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: *#removechar [nombre del personaje] @usuario*` }, Q);
            }
            const usuariosRC = cargarUsuarios();
            const uRC = asegurarUsuario(usuariosRC, targetRC);
            const haremRC = getHaremGrupo(uRC, groupId);
            const idxRC = haremRC.findIndex(p =>
                p.nombre.toLowerCase() === charNombreRC.toLowerCase() ||
                p.nombre.toLowerCase().includes(charNombreRC.toLowerCase())
            );
            if (idxRC === -1) {
                return sock.sendMessage(jid, {
                    text: `${ERR} \`${targetRC.split('@')[0]}\` no tiene a *${charNombreRC}* en su harem.`
                }, Q);
            }
            const [removedChar] = haremRC.splice(idxRC, 1);
            usuariosRC[targetRC] = uRC;
            guardarUsuarios(usuariosRC);
            await sock.sendMessage(jid, {
                text: `${OK} *${removedChar.nombre}* (_${removedChar.serie}_) fue eliminado del harem de \`${targetRC.split('@')[0]}\`.`
            }, Q);
            break;
        }

        // 🗑️ DELETEHAREM — Owner: borra el harem de un usuario (con confirmación)
        case 'deleteharem':
        case 'haremdel':
        case 'borrarharem':
        case 'clearharem': {
            const { isOwner: isOwnerDel } = require('./owners');
            if (!isOwnerDel(senderJid)) {
                return sock.sendMessage(jid, { text: `${ERR} Solo los owners pueden usar este comando.` }, Q);
            }
            const mencionadosDel = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            if (!mencionadosDel.length) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: *#deleteharem @usuario*\nEscribe el comando de nuevo en 60 segundos para confirmar.` }, Q);
            }
            const targetDelJid = mencionadosDel[0];
            const confirmArg = args.find(a => a.toLowerCase() === 'confirm' || a.toLowerCase() === 'confirmar');

            const pendingKey = `${senderJid}:${targetDelJid}`;
            const pending = pendingHaremDelete.get(pendingKey);

            if (!confirmArg && (!pending || Date.now() - pending.timestamp > HAREM_DELETE_EXPIRA)) {
                pendingHaremDelete.set(pendingKey, { timestamp: Date.now() });
                return sock.sendMessage(jid, {
                    text: `${WARN} *¿Seguro que quieres borrar TODA la coleccion de \`${targetDelJid.split('@')[0]}\`?*\n\n_Esto eliminará su harem en este grupo y el harem global._\n\nRepite *#deleteharem @usuario* en los próximos 60 segundos para confirmar.`
                }, Q);
            }

            pendingHaremDelete.delete(pendingKey);

            const usuariosDel = cargarUsuarios();
            const uDel = asegurarUsuario(usuariosDel, targetDelJid);
            const haremGCount = (uDel.haremGrupo?.[groupId] || []).length;
            const haremLegCount = (uDel.harem || []).length;

            if (!uDel.haremGrupo) uDel.haremGrupo = {};
            uDel.haremGrupo[groupId] = [];
            uDel.harem = [];
            usuariosDel[targetDelJid] = uDel;
            guardarUsuarios(usuariosDel);

            await sock.sendMessage(jid, {
                text: `${OK} *Harem eliminado*\n\n${FC} Usuario: \`${targetDelJid.split('@')[0]}\`\n${FI} Personajes borrados: *${haremGCount + haremLegCount}* (${haremGCount} grupo · ${haremLegCount} global)`
            }, Q);
            break;
        }

        // 🔧 FIXDUPE — Solo owners. Muestra personajes con nombre duplicado
        // con el nombre sugerido corregido, en páginas, directo en WhatsApp.
        case 'fixdupe': {
            if (!getIsOwner()(senderJid)) {
                return sock.sendMessage(jid, { text: `${ERR} Este comando es solo para owners.` }, Q);
            }

            // Detectar duplicados en tiempo real sobre la lista actual
            const nombresSeen = new Map(); // nombre_lower → primer índice
            const duplicados  = [];        // { personaje, sugerencia, indice }

            lista.forEach((p, i) => {
                const key = p.nombre.toLowerCase().trim();
                if (nombresSeen.has(key)) {
                    // Es duplicado — sugerir nombre corregido con la serie
                    const serie = (p.serie || '?').replace(/[()]/g, '').trim();
                    const nombreLimpio = p.nombre.trim();
                    const sugerencia = `${nombreLimpio} (${serie})`;
                    duplicados.push({ personaje: p, sugerencia, indice: i });
                } else {
                    nombresSeen.set(key, i);
                }
            });

            if (!duplicados.length) {
                return sock.sendMessage(jid, {
                    text: `${OK} No hay personajes con nombre duplicado. Todo está en orden.`
                }, Q);
            }

            // Paginar resultados (10 por página)
            const { paginar, piePagina } = require('./paginator');
            const POR_PAG = 10;
            const { items: pag, paginaActual, totalPags } = paginar(duplicados, _paginaP, POR_PAG);

            let texto = `${H('Nombres Duplicados')}\n`;
            texto += `_Total: ${duplicados.length} personajes con nombre duplicado_\n`;
            texto += `_Edita personajes.json y cambia el nombre por la sugerencia._\n\n`;

            pag.forEach(({ personaje: p, sugerencia, indice }, i) => {
                const num = (paginaActual - 1) * POR_PAG + i + 1;
                texto += `*${num}.* Índice *${indice}* — *${p.nombre}*\n`;
                texto += `   ${FS} _${p.serie}_\n`;
                texto += `   ID: \`${p.id || 'sin_id'}\`\n`;
                texto += `   ${INFO} Sugerencia: *${sugerencia}*\n\n`;
            });

            if (totalPags > 1) {
                texto += piePagina(paginaActual, totalPags, 'fixdupe');
            }

            await sock.sendMessage(jid, { text: texto }, Q);
            break;
        }

        // 🦹 ROB WAIFU — robarle un personaje a otro usuario
        case 'robwaifu':
        case 'robar':
        case 'steal': {
            if (groupId === 'dm') {
                return sock.sendMessage(jid, { text: `${WARN} Este comando solo funciona en grupos.` }, Q);
            }
            const mencionadosRob = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                .map(j => resolverJid(j.replace(/:\d+@/, '@')))
                .filter(j => j && !j.endsWith('@g.us') && !j.endsWith('@broadcast'));
            if (!mencionadosRob.length) {
                return sock.sendMessage(jid, { text: `${ERR} Uso: #robwaifu @usuario [nombre]\nEjemplo: #robwaifu @amigo Rem` }, Q);
            }
            const victimJid = mencionadosRob[0];
            if (victimJid === senderJid) {
                return sock.sendMessage(jid, { text: `${ERR} No puedes robarte a ti mismo.` }, Q);
            }
            const nombreRob = args.filter(a => !a.startsWith('@')).join(' ').trim();
            if (!nombreRob) {
                return sock.sendMessage(jid, { text: `${ERR} Indica el nombre del personaje a robar.\nUso: #robwaifu @usuario [nombre]` }, Q);
            }

            // Cooldown de 30 minutos para rob
            const ROB_COOLDOWN = 30 * 60 * 1000;
            const ultimoRob = u.cooldowns.robwaifu || 0;
            if (ahora - ultimoRob < ROB_COOLDOWN) {
                const restante = ROB_COOLDOWN - (ahora - ultimoRob);
                return sock.sendMessage(jid, {
                    text: `${WARN} Espera *${msToTime(restante)}* antes de volver a robar.\n${barraCooldown(restante, ROB_COOLDOWN)}`
                }, Q);
            }

            const { u: victimU, usuarios: usersRob } = getUsuarioPersonajes(victimJid);
            const victimHarem = getHaremGrupo(victimU, groupId);
            const idxRob = victimHarem.findIndex(h =>
                (typeof h === 'string' ? h : h.nombre)?.toLowerCase() === nombreRob.toLowerCase()
            );
            if (idxRob === -1) {
                return sock.sendMessage(jid, {
                    text: `${ERR} \`${victimJid.split('@')[0]}\` no tiene a *${nombreRob}* en su harem.`
                }, Q);
            }

            // Costo base: 2× el valor del personaje
            const personajeRob = lista.find(p => p.nombre.toLowerCase() === nombreRob.toLowerCase()) || { valor: 200 };
            const costoRobo = personajeRob.valor * CLAIM_COST_MULTIPLIER * 2;
            if (u.monedas < costoRobo) {
                return sock.sendMessage(jid, {
                    text: `${ERR} Necesitas *${costoRobo.toLocaleString()} coins* para intentar el robo y tienes *${u.monedas.toLocaleString()}*.\n_Gana coins con *#diario*, *#work* o *#crime*._`
                }, Q);
            }

            // 40% de éxito — el personaje puede defenderse
            const exito = Math.random() < 0.40;

            guardarUsuarioSeguro(senderJid, (uGuardado) => {
                uGuardado.monedas -= costoRobo;
                uGuardado.cooldowns.robwaifu = ahora;
                if (exito) {
                    const robado = victimHarem.splice(idxRob, 1)[0];
                    victimU.haremGrupo[groupId] = victimHarem;
                    usersRob[victimJid] = victimU;
                    getHaremGrupo(uGuardado, groupId).push(
                        typeof robado === 'object' ? robado : normalizarPersonajeHarem(personajeRob)
                    );
                }
            });
            if (exito) {
                const usersUpdated = cargarUsuarios();
                usersUpdated[victimJid] = victimU;
                guardarUsuarios(usersUpdated);
            }

            if (exito) {
                await sock.sendMessage(jid, {
                    text: `${OK} \`${pushName}\` le robó *${nombreRob}* a \`${victimJid.split('@')[0]}\`\n${FE} Costo del robo: *${costoRobo.toLocaleString()} coins*`
                }, Q);
            } else {
                await sock.sendMessage(jid, {
                    text: `${ERR} *${nombreRob}* se resistió y el robo falló.\n${FE} Perdiste *${costoRobo.toLocaleString()} coins* en el intento.`
                }, Q);
            }
            break;
        }

    }
    } catch (e) {
        console.error(`[PERSONAJES] Error en cmd "${cmd}":`, e.message, e.stack?.split('\n')[1] || '');
        try {
            await sock.sendMessage(jid, { text: `${ERR} Ocurrió un error procesando el comando. Intenta de nuevo.` }, Q);
        } catch {}
    }
}

module.exports = {
    manejarMensajePersonajes, migracionDuplicados, validarIntegridadPersonajes,
    _internos: { buscarImagenPersonajeConFallback,
        formatCaption, extraerNombreCitado, extraerSerieCitada, cartaCitadaEsRollActivo,
        resolverTagPersonaje, construirQueriesPersonaje, _evaluarTagDanbooru, _tryPixiv,
        _descargarDePools, _descargarImagenSegura, filtrarPinsPorNombre, _enviarCartaConImagen,
    },
};
