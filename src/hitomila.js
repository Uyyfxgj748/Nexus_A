const axios = require('axios');
const PDFDocument = require('pdfkit');

function extraerIdHitomi(entrada) {
    const s = String(entrada || '').trim();
    const m = s.match(/hitomi\.la\/[^\s]*?(\d{4,})/i) || s.match(/(\d{5,})/);
    return m ? m[1] : null;
}

async function obtenerGG() {
    const res = await axios.get('https://ltn.gold-usergeneratedcontent.net/gg.js', { timeout: 15000 });
    const m = res.data.match(/b: '([^']+)'/);
    const b = m ? m[1] : '1798318802/';
    const cases = [...res.data.matchAll(/case (\d+):/g)].map(x => parseInt(x[1]));
    return { b, cases: new Set(cases) };
}

async function obtenerImagenesHitomi(id) {
    const gg = await obtenerGG();
    const jsUrl = `https://ltn.gold-usergeneratedcontent.net/galleries/${id}.js`;
    const res = await axios.get(jsUrl, { timeout: 15000 });
    const jsonStr = res.data.replace(/^var galleryinfo = /, '').replace(/;$/, '');
    const info = JSON.parse(jsonStr);
    const files = info.files || [];

    return files.map(f => {
        const hash = f.hash;
        const inum = parseInt(hash.slice(-1) + hash.slice(-3, -1), 16);
        const sub = gg.cases.has(inum) ? 'b1' : 'a1';
        return `https://${sub}.gold-usergeneratedcontent.net/${gg.b}${inum}/${hash}.webp`;
    });
}

async function cmdHitomila(sock, jid, args) {
    const entrada = args.join(' ').trim();
    if (!entrada) {
        await sock.sendMessage(jid, {
            text: '❌ Uso:\n• *#hitomila <ID>*\n• *#hitomila <link>*\n\nEjemplo: *#hitomila 382369*'
        });
        return;
    }

    const id = extraerIdHitomi(entrada);
    if (!id) {
        await sock.sendMessage(jid, { text: '❌ No pude extraer el ID.' });
        return;
    }

    try {
        const urls = await obtenerImagenesHitomi(id);
        if (!urls.length) {
            await sock.sendMessage(jid, { text: '❌ No encontré imágenes para ese ID.' });
            return;
        }

        const coverBuf = await axios.get(urls[0], { responseType: 'arraybuffer', timeout: 25000 }).then(r => Buffer.from(r.data));

        const caption = [
            '「✦」 *¡Descargando!*',
            '┃',
            '┃ ❖ Título » Galería ' + id,
            '┃ □ Páginas » ' + urls.length,
            '┃ 🔗 https://hitomi.la/galleries/' + id + '.html'
        ].join('\n');

        await sock.sendMessage(jid, { image: coverBuf, caption });

        const doc = new PDFDocument({ autoFirstPage: false, margin: 0, compress: true });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        const pdfPromise = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));

        for (const url of urls) {
            try {
                const buf = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000 }).then(r => Buffer.from(r.data));
                doc.addPage({ size: 'A4', margin: 0 });
                doc.image(buf, 0, 0, { fit: [595, 842], align: 'center', valign: 'center' });
            } catch {}
        }
        doc.end();
        const pdfBuf = await pdfPromise;

        await sock.sendMessage(jid, {
            document: pdfBuf,
            mimetype: 'application/pdf',
            fileName: 'hitomi_' + id + '.pdf'
        });
    } catch (err) {
        console.error('[Hitomila]', err.message);
        await sock.sendMessage(jid, { text: '❌ No pude descargar la galería.' });
    }
}

module.exports = { cmdHitomila };
