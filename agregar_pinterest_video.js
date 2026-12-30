#!/usr/bin/env node
/**
 * Parche: Fix videos de Pinterest + formato elegante + quitar mensajes de progreso
 * Uso: node agregar_pinterest_video.js
 * Debe ejecutarse desde la raíz del bot (donde está la carpeta src/)
 */

const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const HANDLER = path.join(ROOT, 'src', 'handler.js');
const PINTEREST = path.join(ROOT, 'src', 'pinterest.js');

function fail(msg) {
    console.error('\n❌ ' + msg);
    process.exit(1);
}

function ok(msg) {
    console.log('✅ ' + msg);
}

if (!fs.existsSync(HANDLER)) fail('No encontré src/handler.js. Ejecuta este script desde la carpeta raíz del bot (donde está src/).');
if (!fs.existsSync(PINTEREST)) fail('No encontré src/pinterest.js.');

// ── Backup ────────────────────────────────────────────────────────────────
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(HANDLER, HANDLER + '.bak-' + stamp);
fs.copyFileSync(PINTEREST, PINTEREST + '.bak-' + stamp);
ok('Backups creados (.bak-' + stamp + ')');

// ── 1. Actualizar formatearInfoPin en pinterest.js ────────────────────────
let pinContent = fs.readFileSync(PINTEREST, 'utf8');

const newFormatear = `function formatearInfoPin(info, incluirTipo = true) {
    const lineas = [];

    lineas.push('ֺ ˳ּ𑁍 ׁ🍧 〫\\u200b〇ׁ┄ *PIN DE PINTEREST*┄〇ׁ🍧˳ּ𑁍 ׁ ׅ');
    lineas.push('━ׁ┉ׅ─ׁ┉ׅ─ׁ─ׁ─ׁ┉ׅ─ׁ─ׁ┉ׅ─˳ּ𑁍 ┉ׁ─ׅ─ׁ┉ׅ─ׁ─ׁ┉ׅ─ׁ─ׅ┉ׁ━ִ');
    lineas.push('');

    if (info.titulo?.trim()) {
        lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Título: *\${info.titulo.trim()}*\`);
    }
    if (info.descripcion?.trim() && info.descripcion.trim() !== info.titulo?.trim()) {
        lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Descripción: *\${info.descripcion.trim()}*\`);
    }
    if (info.autor || info.username) {
        const display = info.autor || info.username;
        lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Autor: *\${display}*\`);
    }
    if (info.tablero) {
        lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Tablero: *\${info.tablero}*\`);
    }
    if (incluirTipo && info.tipo) {
        lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Tipo: *\${info.tipo === 'video' ? 'Vídeo' : 'Imagen'}*\`);
    }
    if (info.duracion > 0) {
        const seg = Math.round(info.duracion);
        const dur = seg >= 60 ? \`\${Math.floor(seg / 60)}m \${seg % 60}s\` : \`\${seg}s\`;
        lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Duración: *\${dur}*\`);
    }

    return lineas.join('\\n');
}`;

const pinRegex = /function formatearInfoPin\(info, incluirTipo = true\) \{[\s\S]*?return lineas\.join\('\\n'\);\s*\}/;
if (!pinRegex.test(pinContent)) {
    fail('No pude localizar la función formatearInfoPin en src/pinterest.js. El archivo puede haber cambiado.');
}
pinContent = pinContent.replace(pinRegex, newFormatear);
fs.writeFileSync(PINTEREST, pinContent, 'utf8');
ok('src/pinterest.js → formatearInfoPin actualizado');

// ── 2. Actualizar handler.js ──────────────────────────────────────────────
let h = fs.readFileSync(HANDLER, 'utf8');

// Quitar mensaje "Descargando pin..."
h = h.replace(/\s*await sock\.sendMessage\(from, \{ text: `\$\{INFO\} Descargando pin\.\.\.` \}\);\s*/g, '\n    ');

// Quitar mensajes de búsqueda
h = h.replace(/\s*await sock\.sendMessage\(from, \{ text: `\$\{INFO\} Buscando en Pinterest: \*\$\{query\}\*\.\.\.` \}\);\s*/g, '\n');
h = h.replace(/\s*await sock\.sendMessage\(from, \{ text: `\$\{INFO\} Buscando 10 imágenes en Pinterest: \*\$\{query\}\*\.\.\.` \}\);\s*/g, '\n');

// Insertar el fixer si no existe
if (!h.includes('function _fixVideoForWhatsApp')) {
    const fixer = `
// ── Helper: re-codificar video para que WhatsApp lo acepte (Termux) ──────
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const path = require('path');
const fs = require('fs-extra');
const os = require('os');

async function _fixVideoForWhatsApp(buffer) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pinvid-'));
    const inPath  = path.join(tmpDir, 'in.mp4');
    const outPath = path.join(tmpDir, 'out.mp4');
    try {
        await fs.writeFile(inPath, buffer);
        try {
            await execFileAsync('ffmpeg', [
                '-y', '-i', inPath,
                '-c', 'copy',
                '-movflags', '+faststart',
                outPath
            ], { timeout: 30000 });
            const remuxed = await fs.readFile(outPath);
            if (remuxed.length > 1000) return remuxed;
        } catch {}
        await execFileAsync('ffmpeg', [
            '-y', '-i', inPath,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
            '-c:a', 'aac', '-b:a', '96k',
            '-movflags', '+faststart',
            '-pix_fmt', 'yuv420p',
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            outPath
        ], { timeout: 180000 });
        const fixed = await fs.readFile(outPath);
        return fixed.length > 1000 ? fixed : buffer;
    } catch (e) {
        console.error('[PIN-VIDEO] ffmpeg falló:', e.message);
        return buffer;
    } finally {
        try { await fs.remove(tmpDir); } catch {}
    }
}

`;
    const pinMapIdx = h.indexOf('const pinMap = new Map();');
    if (pinMapIdx === -1) fail('No encontré "const pinMap = new Map();" en handler.js');
    const insertAt = h.indexOf('\\n', pinMapIdx) + 1;
    h = h.slice(0, insertAt) + fixer + h.slice(insertAt);
    ok('Función _fixVideoForWhatsApp insertada');
} else {
    ok('_fixVideoForWhatsApp ya existía, no se duplicó');
}

// Usar el fixer en el camino cheerio
h = h.replace(
    /if \(tipo === 'video'\) \{\s*const buf = await _descargarImgBuffer\(mediaUrl\);\s*await sock\.sendMessage\(from, \{ video: buf, caption, mimetype: 'video\/mp4' \}\);/g,
    `if (tipo === 'video') {
            let buf = await _descargarImgBuffer(mediaUrl);
            buf = await _fixVideoForWhatsApp(buf);
            await sock.sendMessage(from, { video: buf, caption, mimetype: 'video/mp4' });`
);

// Usar el fixer en el camino legacy
h = h.replace(
    /if \(tipo === 'video'\) \{\s*await sock\.sendMessage\(from, \{ video: buffer, caption, mimetype: 'video\/mp4' \}\);/g,
    `if (tipo === 'video') {
            const fixed = await _fixVideoForWhatsApp(buffer);
            await sock.sendMessage(from, { video: fixed, caption, mimetype: 'video/mp4' });`
);

// Actualizar caption del camino cheerio
h = h.replace(
    /const caption = `◈ \*Pinterest\*\$\{titulo \? `\\\\n◇ \$\{titulo\}` : ''\}`;/g,
    `const caption = formatearInfoPin({ titulo, tipo, descripcion: '', autor: '' }) || '◈ *Pinterest*';`
);

// Actualizar _buildPinCaption
const newCaptionFn = `function _buildPinCaption(query, item) {
    const lineas = [];
    lineas.push('ֺ ˳ּ𑁍 ׁ🍧 〫\\u200b〇ׁ┄ *PIN DE PINTEREST*┄〇ׁ🍧˳ּ𑁍 ׁ ׅ');
    lineas.push('━ׁ┉ׅ─ׁ┉ׅ─ׁ─ׁ─ׁ┉ׅ─ׁ─ׁ┉ׅ─˳ּ𑁍 ┉ׁ─ׅ─ׁ┉ׅ─ׁ─ׁ┉ׅ─ׁ─ׅ┉ׁ━ִ');
    lineas.push('');
    lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Búsqueda: *\${query}*\`);
    if (item.titulo) lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Título: *\${item.titulo}*\`);
    if (item.descripcion) lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Descripción: *\${item.descripcion}*\`);
    if (item.autor) lineas.push(\`> ׄㅤ⏤͟͟͞͞✩ Autor: *\${item.autor}*\`);
    return lineas.join('\\n');
}`;

const captionRegex = /function _buildPinCaption\(query, item\) \{[\s\S]*?\n\}/;
if (captionRegex.test(h)) {
    h = h.replace(captionRegex, newCaptionFn);
    ok('_buildPinCaption actualizado');
} else {
    console.log('⚠️  No se encontró _buildPinCaption (puede que no exista en tu versión). Se continúa.');
}

fs.writeFileSync(HANDLER, h, 'utf8');
ok('src/handler.js actualizado');

console.log('\\n🎉 Parche aplicado correctamente.');
console.log('Reinicia el bot con: pm2 restart nexus-bot');
console.log('Si algo sale mal, los archivos originales están respaldados con .bak-' + stamp);
