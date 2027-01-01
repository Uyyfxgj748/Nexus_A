// #pinvideo <búsqueda>: encuentra un video en Pinterest
const axios = require('axios');
const fs = require('fs-extra');
const os = require('os');
const path = require('path');
const run = require('util').promisify(require('child_process').execFile);
const { fetchPinInfo } = require('./pinterest');
const { captionPin } = require('./pin_info');
const { tarjeta } = require('./imagenes_juego');

const vistos = new Map(); // para no repetir el mismo video en cada chat

async function buscarEnScope(consulta, scope) {
    const origen = `/search/${scope}/?q=${encodeURIComponent(consulta)}&rs=typed`;
    const datos = { options: { query: consulta, scope, rs: 'typed', redux_normalize_feed: true }, context: {} };
    const res = await axios.get('https://id.pinterest.com/resource/BaseSearchResource/get/', {
        params: { source_url: origen, data: JSON.stringify(datos) },
        headers: {
            accept: 'application/json, text/javascript, */*; q=0.01',
            referer: 'https://id.pinterest.com/',
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
            'x-requested-with': 'XMLHttpRequest',
            'x-pinterest-pws-handler': 'www/index.js',
        },
        timeout: 15000,
    });
    return (res.data?.resource_response?.data?.results || []).filter(x => x?.id);
}

const likesDe = o => Object.values(o || {}).reduce((a, b) => a + Number(b || 0), 0) || undefined;

function mejorVideo(p) {
    const lista = Object.values(p.videos?.video_list || {}).filter(v => v?.url);
    return lista.find(v => v.url.endsWith('.mp4')) || lista[0];
}

// Junta varias búsquedas, porque la de solo videos a veces llega vacía
async function buscarPins(consulta) {
    const { buscarPinsDirecto } = require('./pinterest');
    const intentos = [
        ['videos', () => buscarEnScope(consulta, 'videos')],
        ['pins', () => buscarEnScope(consulta + ' video', 'pins')],
        ['directo', async () => (await buscarPinsDirecto(consulta + ' video'))
            .map(x => ({ id: x.urlPin?.match(/\/pin\/(\d+)/)?.[1], title: x.titulo }))],
    ];
    const todos = new Map();
    for (const [nombre, buscar] of intentos) {
        const lista = await buscar().catch(e => { console.log('[PINVIDEO]', nombre, e.message); return []; });
        console.log('[PINVIDEO]', nombre, '| resultados:', lista.length, '| con video:', lista.filter(mejorVideo).length);
        for (const p of lista) if (p.id && !todos.has(p.id)) todos.set(p.id, p);
        if ([...todos.values()].some(mejorVideo)) break;
    }
    return [...todos.values()];
}

// Abre la página del pin y busca el archivo de video
async function videoDeLaPagina(id) {
    const res = await axios.get(`https://www.pinterest.com/pin/${id}/`, {
        headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' },
        timeout: 12000,
    });
    const html = String(res.data).replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    const links = html.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\\\s<>]+?\.(?:mp4|m3u8)/g) || [];
    return links.find(u => u.endsWith('.mp4')) || links[0] || null;
}

// Busca un pin con video y devuelve sus datos, o null
async function buscarVideo(consulta, chat) {
    const llave = chat + '|' + consulta.toLowerCase();
    const usados = vistos.get(llave) || new Set();
    // Con video sirve cualquier ID; para abrir la página se necesita un ID numérico
    const pins = (await buscarPins(consulta))
        .filter(x => mejorVideo(x) ? !usados.has(x.id) : /^\d+$/.test(String(x.id)) && !usados.has(x.id))
        .sort(() => Math.random() - 0.5);

    const candidatos = [...pins.filter(mejorVideo), ...pins.filter(x => !mejorVideo(x)).slice(0, 14)];
    for (const p of candidatos.slice(0, 14)) {
        const v = mejorVideo(p);
        const extra = v ? null : await fetchPinInfo(p.id).catch(() => null);
        const url = v?.url || extra?.videoUrl || await videoDeLaPagina(p.id).catch(() => null);
        if (!url) continue;
        usados.add(p.id);
        vistos.set(llave, usados);
        if (vistos.size > 200) vistos.delete(vistos.keys().next().value);
        return {
            url,
            info: {
                tipo: 'video',
                titulo: p.title || extra?.titulo,
                descripcion: p.description || extra?.descripcion,
                autor: p.pinner?.full_name || p.pinner?.username || extra?.autor,
                likes: likesDe(p.reaction_counts) || extra?.likes,
                fecha: p.created_at || extra?.createdAt,
                duracion: v?.duration || extra?.duracion,
            },
        };
    }
    return null;
}

// ffmpeg lee el link (mp4 o m3u8) y lo deja listo para WhatsApp
async function convertir(url) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pinvideo-'));
    const salida = path.join(dir, 'out.mp4');
    try {
        await run('ffmpeg', ['-y', '-i', url, '-t', '180',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p',
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', salida],
            { timeout: 180000, maxBuffer: 20 * 1024 * 1024 });
        return await fs.readFile(salida);
    } finally {
        await fs.remove(dir).catch(() => {});
    }
}

// Un solo mensaje: el video con su ficha, o el aviso de que no se pudo
async function cmdPinVideo(sock, jid, consulta) {
    const aviso = t => sock.sendMessage(jid, { text: tarjeta('Pinterest', [t]) });
    if (!consulta) return aviso('✧ Usa: #pinvideo <búsqueda>');
    try {
        const r = await buscarVideo(consulta, jid);
        if (!r) return aviso('✧ No encontré videos para esa búsqueda');
        await sock.sendMessage(jid, { video: await convertir(r.url), mimetype: 'video/mp4', caption: captionPin(r.info, consulta) });
    } catch (e) {
        console.log('[PINVIDEO]', String(e.message).slice(0, 300));
        await aviso('✧ No pude descargar el video, intenta de nuevo');
    }
}

module.exports = { cmdPinVideo };
