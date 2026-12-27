// ─────────────────────────────────────────────────────────────
//  imagenValida.js — ¿este Buffer es realmente una imagen?
//  Muchos sitios (hotlink, Cloudflare, errores 403) devuelven una página HTML con
//  código 200; si eso se manda como "imagen", WhatsApp muestra un cuadro en blanco
//  que no se puede abrir.
// ─────────────────────────────────────────────────────────────

// Devuelve 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' o null si no es una imagen
function tipoImagen(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 1500) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
    return null;
}

// 'gif' | 'webm' | 'mp4' o null (una página de error NO es un video)
function tipoVideo(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 1500) return null;
    if (buf.toString('ascii', 0, 3) === 'GIF') return 'gif';
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
    if (buf.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
    return null;
}

module.exports = { tipoImagen, tipoVideo };
