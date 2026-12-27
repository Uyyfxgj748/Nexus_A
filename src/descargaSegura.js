// ─────────────────────────────────────────────────────────────
//  descargaSegura.js — descargar una imagen y comprobar que SÍ es una imagen
//
//  Pasarle la URL a WhatsApp ({ image: { url } }) falla con muchos sitios (hotlink, 403, Cloudflare):
//  responden con una página de error y WhatsApp la muestra como una imagen en blanco que no abre.
//  Aquí se descarga con headers de navegador, se verifica por el contenido y se manda el archivo.
// ─────────────────────────────────────────────────────────────
const axios = require('axios');
const { tipoImagen } = require('./imagenValida');

const HEADERS_NAVEGADOR = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
};

// Originales de 10-20 MB tardan o fallan al subirse: se reducen a 1600 px
async function reducirImagen(buf) {
    try {
        const sharp = require('sharp');
        return await sharp(buf, { failOn: 'none', limitInputPixels: false }).rotate()
            .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 85 }).toBuffer();
    } catch { return null; }
}

async function descargarImagenSegura(url) {
    let origen;
    try { origen = new URL(url).origin + '/'; } catch { throw new Error('URL inválida'); }
    const r = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 20000,
        maxContentLength: 40 * 1024 * 1024,
        headers: { ...HEADERS_NAVEGADOR, Referer: origen, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
    });
    let buf = Buffer.from(r.data);
    const tipo = tipoImagen(buf);
    if (!tipo || tipo === 'image/gif') throw new Error('la respuesta no es una imagen válida');
    if (buf.length > 3.5 * 1024 * 1024) {
        const chico = await reducirImagen(buf);
        if (chico && chico.length > 1500) buf = chico;
        else if (buf.length > 12 * 1024 * 1024) throw new Error('imagen demasiado pesada');
    }
    return buf;
}

// De 2 en 2: gana la que llegue antes; si fallan, siguen las siguientes
async function descargarPrimeraValida(urls, maxIntentos = 6) {
    const lista = urls.slice(0, maxIntentos);
    for (let i = 0; i < lista.length; i += 2) {
        try {
            return await Promise.any(lista.slice(i, i + 2).map(u => descargarImagenSegura(u)));
        } catch (err) {
            console.warn('[Descarga] ⚠️ imagen descartada:', (err.errors?.[0] || err).message);
        }
    }
    return null;
}

module.exports = { descargarImagenSegura, descargarPrimeraValida, reducirImagen };
