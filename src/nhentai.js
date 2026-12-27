const axios = require('axios');
const PDFDocument = require('pdfkit');

const API_KEY = 'nhk_hfNK-9cODyLPffNLn_qrimTgBm-IRkMz2UPJO2Nv_qbfGTWZ';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

function extraerIdNhentai(entrada) {
    const s = String(entrada || '').trim();
    const m = s.match(/nhentai\.net\/g\/(\d+)/i) || s.match(/^(\d{5,})$/);
    return m ? m[1] : null;
}

async function cmdNhentai(sock, jid, args) {
    const entrada = args.join(' ').trim();
    if (!entrada) {
        await sock.sendMessage(jid, {
            text: '❌ Uso:\n• *#nhentai <ID>*\n• *#nhentai <link>*\n\nEjemplo: *#nhentai 544605*'
        });
        return;
    }

    const id = extraerIdNhentai(entrada);
    if (!id) {
        await sock.sendMessage(jid, { text: '❌ No pude extraer el ID.' });
        return;
    }

    try {
        const res = await axios.get(`https://nhentai.net/api/v2/galleries/${id}`, {
            timeout: 20000,
            headers: {
                'User-Agent': UA,
                'Authorization': `Key ${API_KEY}`,
                'Referer': 'https://nhentai.net/'
            }
        });

        const info = res.data;
        const pages = info.pages || [];
        if (!pages.length) {
            await sock.sendMessage(jid, { text: '❌ No encontré páginas.' });
            return;
        }

        const coverUrl = 'https://i.nhentai.net/' + info.cover.path;
        const coverBuf = await axios.get(coverUrl, {
            responseType: 'arraybuffer',
            timeout: 20000,
            headers: { 'User-Agent': UA, 'Referer': 'https://nhentai.net/' }
        }).then(r => Buffer.from(r.data));

        const titulo = info.title?.pretty || info.title?.english || 'Sin título';
        const tags = (info.tags || []).filter(t => t.type === 'tag').map(t => t.name).slice(0, 6).join(', ');

        const caption = [
            '「✦」 *¡Descargando!*',
            '┃',
            '┃ ❖ Título » ' + titulo,
            '┃ □ Páginas » ' + pages.length,
            '┃ 🏷️ Tags » ' + (tags || '—'),
            '┃ 🔗 https://nhentai.net/g/' + id + '/'
        ].join('\n');

        await sock.sendMessage(jid, { image: coverBuf, caption });

        const doc = new PDFDocument({ autoFirstPage: false, margin: 0, compress: true });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        const pdfPromise = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));

        for (const page of pages) {
            const url = 'https://i.nhentai.net/' + page.path;
            try {
                const buf = await axios.get(url, {
                    responseType: 'arraybuffer',
                    timeout: 20000,
                    headers: { 'User-Agent': UA, 'Referer': 'https://nhentai.net/' }
                }).then(r => Buffer.from(r.data));
                doc.addPage({ size: 'A4', margin: 0 });
                doc.image(buf, 0, 0, { fit: [595, 842], align: 'center', valign: 'center' });
            } catch {}
        }
        doc.end();
        const pdfBuf = await pdfPromise;

        await sock.sendMessage(jid, {
            document: pdfBuf,
            mimetype: 'application/pdf',
            fileName: 'nhentai_' + id + '.pdf'
        });
    } catch (err) {
        console.error('[Nhentai]', err.message);
        await sock.sendMessage(jid, { text: '❌ No pude descargar la galería.' });
    }
}

module.exports = { cmdNhentai };
