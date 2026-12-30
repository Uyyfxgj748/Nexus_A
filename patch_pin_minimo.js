const fs = require('fs');
const path = require('path');

const handlerPath = path.join(__dirname, 'src', 'handler.js');
const backupPath = path.join(__dirname, 'src', 'handler.js.bak_minimo');

console.log('Leyendo handler.js...');
let code = fs.readFileSync(handlerPath, 'utf8');

// Backup
fs.copyFileSync(handlerPath, backupPath);
console.log('Backup: src/handler.js.bak_minimo');

// Función de descarga de video con yt-dlp
const ytDlpCode = `
// ── yt-dlp fallback para videos de Pinterest ──────────────────────────────
const { execFile } = require('child_process');
const _execFile = require('util').promisify(execFile);

async function _descargarVideoPinYtDlp(url) {
    const tmpDir = path.join(__dirname, '..', 'tmp');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const outPath = path.join(tmpDir, 'pin_' + Date.now() + '.mp4');
    try {
        await _execFile('yt-dlp', ['-f', 'best[ext=mp4]/best', '--no-playlist', '-o', outPath, url], { timeout: 60000 });
        if (fs.existsSync(outPath)) {
            const buf = fs.readFileSync(outPath);
            try { fs.unlinkSync(outPath); } catch {}
            return buf.length > 1000 ? buf : null;
        }
    } catch (e) {
        console.log('[PIN-VIDEO] yt-dlp:', e.message);
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    }
    return null;
}
`;

// Insertar después de la declaración de _UA_PIN
const marker = "const _UA_PIN = 'Mozilla/5.0";
const markerIdx = code.indexOf(marker);
if (markerIdx === -1) {
    console.log('No se encontró el marcador. Abortando.');
    process.exit(1);
}
const lineEnd = code.indexOf('\\n', markerIdx);
code = code.slice(0, lineEnd + 1) + ytDlpCode + code.slice(lineEnd + 1);
console.log('Función yt-dlp insertada.');

// Mejorar el envío de video en _manejarDescargaPin
const oldSend = `if (tipo === 'video') {
            const buf = await _descargarImgBuffer(mediaUrl);
            await sock.sendMessage(from, { video: buf, caption, mimetype: 'video/mp4' });
        }`;

const newSend = `if (tipo === 'video') {
            let buf = await _descargarVideoPinYtDlp(url);
            if (!buf) {
                try { buf = await _descargarImgBuffer(mediaUrl); } catch {}
            }
            if (buf && buf.length > 1000) {
                await sock.sendMessage(from, { video: buf, caption, mimetype: 'video/mp4' });
            } else {
                await sock.sendMessage(from, { text: caption + '\\n\\n' + (mediaUrl || url) });
            }
        }`;

if (code.includes(oldSend)) {
    code = code.replace(oldSend, newSend);
    console.log('Envío de video actualizado.');
} else {
    console.log('No se encontró el bloque exacto de video. Revisa manualmente.');
}

fs.writeFileSync(handlerPath, code);
console.log('\\nListo. Reinicia: pm2 restart nexus-bot');
