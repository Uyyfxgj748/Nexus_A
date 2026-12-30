const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const util = require('util');
const execFileAsync = util.promisify(execFile);

const handlerPath = path.join(__dirname, 'src', 'handler.js');
const backupPath = path.join(__dirname, 'src', 'handler.js.bak_pin_video');

console.log('Leyendo handler.js...');
let code = fs.readFileSync(handlerPath, 'utf8');

fs.copyFileSync(handlerPath, backupPath);
console.log('Backup: src/handler.js.bak_pin_video');

// Nueva función de descarga de video con yt-dlp
const ytDlpFunc = `
// ── Descarga de video Pinterest con yt-dlp (fallback robusto) ─────────────
async function _descargarVideoPin(url) {
    const tmpDir = path.join(__dirname, '..', 'tmp');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const outPath = path.join(tmpDir, 'pin_' + Date.now() + '.mp4');
    try {
        await execFileAsync('yt-dlp', [
            '-f', 'best[ext=mp4]/best',
            '--no-playlist',
            '-o', outPath,
            url
        ], { timeout: 60000 });
        if (fs.existsSync(outPath)) {
            const buf = fs.readFileSync(outPath);
            fs.unlinkSync(outPath);
            return buf;
        }
    } catch (e) {
        console.log('[PIN] yt-dlp falló:', e.message);
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    }
    return null;
}
`;

// Insertar la función después de _descargarImgBuffer
const insertAfter = 'function _descargarImgBuffer(url) {';
const idx = code.indexOf(insertAfter);
if (idx !== -1) {
    const endOfFunc = code.indexOf('\\n}\\n', idx) + 3;
    code = code.slice(0, endOfFunc) + '\\n' + ytDlpFunc + code.slice(endOfFunc);
    console.log('Función yt-dlp insertada.');
}

// Mejorar el manejo de video en _manejarDescargaPin
const oldVideoSend = `if (tipo === 'video') {
            const buf = await _descargarImgBuffer(mediaUrl);
            await sock.sendMessage(from, { video: buf, caption, mimetype: 'video/mp4' });
        }`;

const newVideoSend = `if (tipo === 'video') {
            let buf = await _descargarVideoPin(url);
            if (!buf || buf.length < 1000) {
                try { buf = await _descargarImgBuffer(mediaUrl); } catch {}
            }
            if (buf && buf.length > 1000) {
                await sock.sendMessage(from, { video: buf, caption, mimetype: 'video/mp4' });
            } else {
                await sock.sendMessage(from, { text: caption + '\\n\\n' + url });
            }
        }`;

if (code.includes(oldVideoSend)) {
    code = code.replace(oldVideoSend, newVideoSend);
    console.log('Envío de video mejorado.');
}

// Quitar mensaje de buscando
code = code.replace(
    /await sock\\.sendMessage\\(from, \\{ text: \\`\\$\\{INFO\\} Descargando pin\\.\\.\\.\\` \\}\\);/g,
    '// Descargando...'
);
console.log('Mensaje de descargando eliminado.');

fs.writeFileSync(handlerPath, code);
console.log('\\nhandler.js actualizado.');
console.log('Reinicia: pm2 restart nexus-bot');
