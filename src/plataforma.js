// ─────────────────────────────────────────────────────────────
//  plataforma.js — rutas y binarios según dónde corra el bot
//  (Replit, VPS Linux o Termux/Android). Sin dependencias extra.
//
//  Variables de entorno opcionales (.env):
//    FFMPEG_PATH   → ruta manual de ffmpeg
//    YTDLP_PATH    → ruta manual de yt-dlp
//    PUBLIC_DOMAIN → dominio público HTTPS (sin https://), p. ej. un túnel
// ─────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const esTermux = Boolean(process.env.TERMUX_VERSION)
    || (process.env.PREFIX || '').includes('com.termux')
    || process.platform === 'android';

const cache = {};

// Busca un binario en el PATH (solo se usa con nombres fijos, nunca con input de usuarios)
function _enPath(nombre) {
    try {
        const ruta = execFileSync('sh', ['-c', `command -v ${nombre}`], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 5000
        }).trim();
        return ruta || null;
    } catch {
        return null;
    }
}

function _ffmpegEmpaquetado() {
    try { return require('@ffmpeg-installer/ffmpeg').path; } catch { return null; }
}

// ── ffmpeg ───────────────────────────────────────────────────
// Termux: ffmpeg del sistema primero (el binario de @ffmpeg-installer no existe para Android).
// Resto:  se mantiene el comportamiento original (empaquetado primero, luego el del sistema).
function ffmpegPath() {
    if (cache.ffmpeg) return cache.ffmpeg;

    const manual = (process.env.FFMPEG_PATH || '').trim();
    if (manual) return (cache.ffmpeg = manual);

    const fuentes = esTermux
        ? [() => _enPath('ffmpeg'), _ffmpegEmpaquetado]
        : [_ffmpegEmpaquetado, () => _enPath('ffmpeg')];

    for (const buscar of fuentes) {
        const ruta = buscar();
        if (ruta) return (cache.ffmpeg = ruta);
    }
    return (cache.ffmpeg = 'ffmpeg'); // último recurso: que lo resuelva el PATH
}

// ── yt-dlp ───────────────────────────────────────────────────
const YTDLP_LOCAL = path.join(__dirname, '..', 'yt-dlp');

// Termux: si hay un yt-dlp instalado en el sistema (pkg / pip) se usa ese.
// Resto:  el archivo yt-dlp de la raíz del proyecto, como antes.
function ytdlpPath() {
    if (cache.ytdlp) return cache.ytdlp;

    const manual = (process.env.YTDLP_PATH || '').trim();
    if (manual) return (cache.ytdlp = manual);

    if (esTermux) {
        const sistema = _enPath('yt-dlp');
        if (sistema) return (cache.ytdlp = sistema);
    }
    return (cache.ytdlp = YTDLP_LOCAL);
}

// ── Fuentes ──────────────────────────────────────────────────
// Devuelve la primera ruta que exista; si ninguna existe, devuelve la primera
// (así el mensaje de error sigue mostrando la ruta "esperada").
function buscarFuente(candidatas) {
    const lista = candidatas.filter(Boolean);
    const existente = lista.find(p => {
        try { return fs.existsSync(p); } catch { return false; }
    });
    return existente || lista[0];
}

// ── Dominio público ──────────────────────────────────────────
// PUBLIC_DOMAIN (túnel/VPS) → REPLIT_DEV_DOMAIN → REPLIT_DOMAINS. Devuelve '' si no hay ninguno.
function dominioPublico() {
    const d = (
        process.env.PUBLIC_DOMAIN
        || process.env.REPLIT_DEV_DOMAIN
        || (process.env.REPLIT_DOMAINS || '').split(',')[0]
        || ''
    ).trim();
    return d.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

module.exports = {
    esTermux,
    ffmpegPath,
    ytdlpPath,
    YTDLP_LOCAL,
    buscarFuente,
    dominioPublico
};
