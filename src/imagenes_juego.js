// Fotos para luchadores y jefes (se guardan para no buscarlas dos veces) y estilo de los mensajes
const path = require('path');
const crypto = require('crypto');
const fs = require('fs-extra');

const CARPETA = path.join(__dirname, '../data/img_juego');
const ESPERA_MAX = 8000;
const enCurso = new Map();

// Letras en negrita serif (las tildes se conservan)
const negrita = t => String(t).toUpperCase().normalize('NFD').replace(/[A-Z]/g, c => String.fromCodePoint(0x1D400 + c.charCodeAt(0) - 65));

function tarjeta(titulo, lineas, pie, tal_cual) {
    return `꒰ঌ ${tal_cual ? `*${titulo}*` : negrita(titulo)} ໒꒱\n` + lineas.map(l => `┊ ${l}`).join('\n') + `\n୨୧ ─────── ୨୧` + (pie ? `\n✧ ${pie}` : '');
}

async function preparar(buf) {
    try {
        const sharp = require('sharp');
        return await sharp(buf).rotate().resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    } catch { return buf; }
}

async function obtener(clave, buscar) {
    const ruta = path.join(CARPETA, crypto.createHash('sha1').update(clave).digest('hex') + '.jpg');
    if (fs.existsSync(ruta)) return fs.readFileSync(ruta);
    if (!enCurso.has(clave)) {
        const tarea = (async () => {
            const hallada = await buscar();
            if (!hallada) return null;
            const buf = await preparar(hallada);
            fs.ensureDirSync(CARPETA);
            fs.writeFileSync(ruta, buf);
            return buf;
        })().catch(e => { console.log('[ImgJuego]', e.message); return null; })
            .finally(() => enCurso.delete(clave));
        enCurso.set(clave, tarea);
    }
    let reloj;
    const limite = new Promise(r => { reloj = setTimeout(r, ESPERA_MAX, null); });
    const buf = await Promise.race([enCurso.get(clave), limite]);
    clearTimeout(reloj);
    return buf;
}

const sinTildes = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const imagenPersonaje = p => obtener('char:' + p.nombre + '|' + (p.serie || ''), async () => {
    const { _internos } = require('./personajes');
    const r = await _internos.buscarImagenPersonajeConFallback(p, false);
    if (r?.buffer) return r.buffer;
    return r?.url ? require('./descargaSegura').descargarImagenSegura(r.url) : null;
});

// Busca en Pinterest y solo acepta pines cuyo título mencione alguna de las palabras
async function buscarPin(consulta, palabras) {
    const { buscarPinsDirecto } = require('./pinterest');
    const { descargarPrimeraValida } = require('./descargaSegura');
    const pines = await buscarPinsDirecto(consulta);
    const buenos = pines.filter(x => palabras.some(w => sinTildes(x.titulo).includes(w)));
    console.log('[ImgJuego]', consulta, '| pines:', pines.length, '| coinciden:', buenos.length);
    if (!buenos.length) return null;
    return descargarPrimeraValida(buenos.map(x => x.url).sort(() => Math.random() - 0.5));
}

// El personaje atacando; si no hay una que coincida, su foto normal
async function imagenAtaque(p) {
    const palabras = sinTildes(p.nombre).split(/\s+/).filter(w => w.length >= 3);
    const ataque = palabras.length
        ? await obtener('atk:' + p.nombre + '|' + (p.serie || ''), () => buscarPin(`${p.nombre} ${p.serie || ''} attack fight anime`, palabras))
        : null;
    return ataque || imagenPersonaje(p);
}

const BUSQUEDA_JEFE = {
    'Dragón del Vacío': ['void dragon fantasy art', ['dragon']],
    'Rey Demonio': ['demon king anime art', ['demon']],
    'Titán de Hierro': ['iron titan golem fantasy art', ['titan', 'golem']],
    'Hidra Carmesí': ['red hydra monster fantasy art', ['hydra', 'hidra']],
    'Bruja del Eclipse': ['eclipse witch anime art', ['witch', 'bruja']],
};

const imagenJefe = nombre => obtener('jefe2:' + nombre, () => buscarPin(...(BUSQUEDA_JEFE[nombre] || [nombre, ['boss']])));

// Manda la foto con el texto; si no hay foto o falla la subida, solo el texto
async function enviar(sock, jid, texto, imagen, extra = {}) {
    if (imagen) {
        try { return await sock.sendMessage(jid, { image: imagen, caption: texto, ...extra }); } catch (e) { console.log('[ImgJuego]', e.message); }
    }
    return sock.sendMessage(jid, { text: texto, ...extra });
}

module.exports = { tarjeta, imagenPersonaje, imagenAtaque, imagenJefe, enviar };
