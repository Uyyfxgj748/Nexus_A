const axios = require('axios');
const PDFDocument = require('pdfkit');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

function extraerIdEhentai(entrada) {
    const s = String(entrada || '').trim();
    const m = s.match(/e-hentai\.org\/g\/(\d+)\/([a-f0-9]+)/i);
    if (m) return { gid: m[1], token: m[2] };
    const m2 = s.match(/^(\d+)\/([a-f0-9]+)$/);
    if (m2) return { gid: m2[1], token: m2[2] };
    return null;
}

async function obtenerInfoEhentai(gid, token) {
    const url = `https://e-hentai.org/g/${gid}/${token}/`;
    const res = await axios.get(url, { timeout: 15000, headers: { 'User-Agent': UA } });
    const html = res.data;

    const title = (html.match(/<h1 id="gn">([^<]+)<\/h1>/) || [])[1] || 'Sin título';
    const pages = (html.match(/Length:<\/td><td[^>]*>(\d+)/) || [])[1] || '?';
    const category = (html.match(/<div id="gdc">.*?<div[^>]*>([^<]+)/s) || [])[1] || '—';
    const artist = (html.match(/artist:([^"]+)/) || [])[1] || '—';
    const language = (html.match(/language:([^"]+)/) || [])[1] || '—';

    const pageUrls = [...html.matchAll(/https:\/\/e-hentai\.org\/s\/[^"]+/g)].map(m => m[0]);

    return { title, pages, category, artist, language, pageUrls };
}

async function obtenerImagenUrl(pageUrl) {
    try {
        const res = await axios.get(pageUrl, {
            timeout: 12000,
            headers: { 'User-Agent': UA, 'Referer': 'https://e-hentai.org/' }
        });
        const m = res.data.match(/id="img" src="([^"]+)"/);
        return m ? m[1] : null;
    } catch {
        return null;
    }
}

async function descargarImagen(url) {
    try {
        const res = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 15000,
            headers: { 'User-Agent': UA, 'Referer': 'https://e-hentai.org/' }
        });
        return Buffer.from(res.data);
    } catch {
        return null;
    }
}

async function cmdEhentai(sock, jid, args) {
    const entrada = args.join(' ').trim();
    if (!entrada) {
        await sock.sendMessage(jid, {
            text: '❌ Uso:\n• *#ehentai <link>*\n\nEjemplo:\n#ehentai https://e-hentai.org/g/4434082/05e2884d03/'
        });
        return;
    }

    const ids = extraerIdEhentai(entrada);
    if (!ids || !ids.token) {
        await sock.sendMessage(jid, { text: '❌ Necesito el link completo.\n\nEjemplo:\n#ehentai https://e-hentai.org/g/4434082/05e2884d03/' });
        return;
    }

    try {
        const info = await obtenerInfoEhentai(ids.gid, ids.token);
        if (!info.pageUrls.length) {
            await sock.sendMessage(jid, { text: '❌ No encontré páginas.' });
            return;
        }

        const coverUrl = await obtenerImagenUrl(info.pageUrls[0]);
        const coverBuf = await descargarImagen(coverUrl);
        if (!coverBuf || coverBuf.length < 1000) {
            await sock.sendMessage(jid, { text: '❌ No pude obtener la portada.' });
            return;
        }

        const caption = [
            '「✦」 *¡Descargando!*',
            '┃',
            '┃ ❖ Título » ' + info.title,
            '┃ □ Páginas » ' + info.pages,
            '┃ ❖ Tipo » ' + info.category,
            '┃ ✏️ Artistas » ' + info.artist,
            '┃ 🌐 Idioma » ' + info.language,
            '┃ 🔗 https://e-hentai.org/g/' + ids.gid + '/' + ids.token + '/'
        ].join('\n');

        await sock.sendMessage(jid, { image: coverBuf, caption });

        // PDF con máximo 20 páginas
        const maxPages = Math.min(info.pageUrls.length, 20);
        const doc = new PDFDocument({ autoFirstPage: false, margin: 0, compress: true });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        const pdfPromise = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));

        let agregadas = 0;
        for (let i = 0; i < maxPages; i++) {
            const imgUrl = await obtenerImagenUrl(info.pageUrls[i]);
            if (!imgUrl) continue;
            const buf = await descargarImagen(imgUrl);
            if (!buf || buf.length < 1000) continue;
            try {
                doc.addPage({ size: 'A4', margin: 0 });
                doc.image(buf, 0, 0, { fit: [595, 842], align: 'center', valign: 'center' });
                agregadas++;
            } catch {}
            if (i > 0 && i % 4 === 0) await new Promise(r => setTimeout(r, 100));
        }

        doc.end();
        const pdfBuf = await pdfPromise;

        if (agregadas > 0) {
            await sock.sendMessage(jid, {
                document: pdfBuf,
                mimetype: 'application/pdf',
                fileName: 'ehentai_' + ids.gid + '.pdf'
            });
        }
    } catch (err) {
        console.error('[Ehentai]', err.message);
        await sock.sendMessage(jid, { text: '❌ No pude descargar la galería.' });
    }
}

module.exports = { cmdEhentai };
