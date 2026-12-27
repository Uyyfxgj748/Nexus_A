const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const EXTS_IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const EXTS_GIF = new Set(['.gif']);
const EXTS_VIDEO = new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm']);
const ALL_EXTS = new Set([...EXTS_IMAGE, ...EXTS_GIF, ...EXTS_VIDEO]);

// Cache corto: evita consultar el sistema de archivos en cada comando.
const CACHE_TTL_MS = 30_000;
const _directoryCache = new Map();
const _recentCache = new Map();

async function listarArchivos(carpeta) {
    const rutaAbs = path.isAbsolute(carpeta)
        ? carpeta
        : path.join(__dirname, '..', carpeta);
    const now = Date.now();
    const cached = _directoryCache.get(rutaAbs);

    if (cached && now - cached.timestamp < CACHE_TTL_MS) {
        return { rutaAbs, archivos: cached.archivos };
    }

    let nombres;
    try {
        nombres = await fsp.readdir(rutaAbs);
    } catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
            _directoryCache.set(rutaAbs, { timestamp: now, archivos: [] });
            return { rutaAbs, archivos: [] };
        }
        throw err;
    }

    const archivos = nombres.filter(nombre => {
        if (!nombre || nombre.startsWith('.')) return false;
        return ALL_EXTS.has(path.extname(nombre).toLowerCase());
    });

    _directoryCache.set(rutaAbs, { timestamp: now, archivos });
    return { rutaAbs, archivos };
}

async function obtenerArchivoAleatorio(carpeta) {
    const { rutaAbs, archivos } = await listarArchivos(carpeta);
    if (!archivos.length) return null;

    const maxRecent = Math.min(5, Math.max(1, Math.floor(archivos.length / 2)));
    const recent = _recentCache.get(rutaAbs) || [];
    let candidatos = archivos.filter(nombre => !recent.includes(nombre));

    if (!candidatos.length) {
        _recentCache.set(rutaAbs, []);
        candidatos = archivos;
    }

    const nombre = candidatos[Math.floor(Math.random() * candidatos.length)];
    recent.push(nombre);
    if (recent.length > maxRecent) recent.shift();
    _recentCache.set(rutaAbs, recent);

    const ext = path.extname(nombre).toLowerCase();
    let tipo = 'video';
    if (EXTS_IMAGE.has(ext)) tipo = 'image';
    else if (EXTS_GIF.has(ext)) tipo = 'gif';

    return { ruta: path.join(rutaAbs, nombre), tipo };
}

async function enviarMediaLocal(sock, jid, carpeta, caption, mentions = [], gifPlayback = false) {
    let archivo;
    try {
        archivo = await obtenerArchivoAleatorio(carpeta);
        if (!archivo) return false;

        // readFile asíncrono: no bloquea el event loop mientras lee medios grandes.
        const buffer = await fsp.readFile(archivo.ruta);
        const base = { caption, mentions };

        if (archivo.tipo === 'image') {
            await sock.sendMessage(jid, { image: buffer, ...base });
        } else if (archivo.tipo === 'gif' || gifPlayback) {
            await sock.sendMessage(jid, { video: buffer, gifPlayback: true, ...base });
        } else {
            await sock.sendMessage(jid, { video: buffer, ...base });
        }
        return true;
    } catch (err) {
        console.error('[MediaLocal] No se pudo enviar el medio:', err?.message || err);
        return false;
    }
}

module.exports = { obtenerArchivoAleatorio, enviarMediaLocal };
