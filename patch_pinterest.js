const fs = require('fs');
const path = require('path');

const handlerPath = path.join(__dirname, 'src', 'handler.js');
const backupPath = path.join(__dirname, 'src', 'handler.js.bak_pin');

console.log('Leyendo handler.js...');
let code = fs.readFileSync(handlerPath, 'utf8');

// Backup
fs.copyFileSync(handlerPath, backupPath);
console.log('Backup creado: src/handler.js.bak_pin');

// 1. Reemplazar _buildPinCaption
const oldCaption = `function _buildPinCaption(query, item) {
    let caption = \`◈ *Pinterest:* \${query}\`;
    if (item.titulo) caption += \`\\n◇ *Título »* \${item.titulo}\`;
    if (item.urlPin) caption += \`\\n\${item.urlPin}\`;
    caption += \`\\n\\n_Responde con otro mensaje para ver más_\`;
    return caption;
}`;

const newCaption = `function _buildPinCaption(query, item) {
    const lines = [];
    lines.push('ֺ ˳ּ𑁍 ׁ🍧 〫 *PIN*┄〇ׁ🍧˳ּ𑁍 ׁ ׅ');
    lines.push('━ׁ┉ׅ─ׁ┉ׅ─ׁ─ׁ─ׁ┉ׅ─ׁ─ׁ┉ׅ─˳ּ𑁍 ┉ׁ─ׅ─ׁ┉ׅ─ׁ─ׁ┉ׅ─ׁ─ׅ┉ׁ━ִ');
    lines.push('> ׄㅤ⏤͟͟͞͞✩ Búsqueda: *' + query + '*');
    if (item.titulo) lines.push('> ׄㅤ⏤͟͟͞͞✩ Título: *' + item.titulo + '*');
    if (item.descripcion) lines.push('> ׄㅤ⏤͟͟͞͞✩ Descripción: *' + item.descripcion + '*');
    const autor = item.autor || item.username;
    if (autor) lines.push('> ׄㅤ⏤͟͟͞͞✩ Autor: *' + autor + '*');
    if (item.likes) lines.push('> ׄㅤ⏤͟͟͞͞✩ Me gusta: *' + item.likes + '*');
    lines.push('━ׁ┉ׅ─ׁ┉ׅ─ׁ─ׁ─ׁ┉ׅ─ׁ─ׁ┉ׅ─˳ּ𑁍 ┉ׁ─ׅ─ׁ┉ׅ─ׁ─ׁ┉ׅ─ׁ─ׅ┉ׁ━ִ');
    lines.push('_Responde para ver otro_');
    return lines.join('\\n');
}`;

if (code.includes('function _buildPinCaption')) {
    code = code.replace(oldCaption, newCaption);
    console.log('Caption actualizado.');
} else {
    console.log('No se encontró _buildPinCaption exacto, intentando inserción...');
}

// 2. Quitar mensaje de "Buscando"
code = code.replace(
    /await sock\.sendMessage\(from, \{ text: \`\$\{INFO\} Buscando en Pinterest: \*\$\{query\}\*\.\.\.\` \}\);/g,
    '// Mensaje de buscando eliminado'
);
code = code.replace(
    /await sock\.sendMessage\(from, \{ text: \`\$\{INFO\} Buscando 10 imágenes en Pinterest: \*\$\{query\}\*\.\.\.\` \}\);/g,
    '// Mensaje de buscando eliminado'
);
console.log('Mensajes de buscando eliminados.');

fs.writeFileSync(handlerPath, code);
console.log('\\nhandler.js actualizado.');
console.log('Reinicia el bot: pm2 restart nexus-bot');
