const fs = require('fs');
let h = fs.readFileSync('src/handler.js', 'utf8');
let p = fs.readFileSync('src/pinterest.js', 'utf8');
if (h.includes('captionPin')) {
    console.log('Ya estaba instalado');
    process.exit(0);
}
if (h.includes('PIN_HELPER') === false) throw new Error('Primero corre arreglar_pin_handler.js');
function cambiar(s, buscar, poner) {
    if (s.includes(buscar) === false) throw new Error('No encontré: ' + buscar);
    return s.replace(buscar, () => poner);
}
function cuerpo(s, firma, nuevo) {
    const a = s.indexOf(firma);
    const b = s.indexOf('\n}\n', a);
    if (a < 0 || b < 0) throw new Error('No encontré: ' + firma);
    return s.slice(0, a) + nuevo + s.slice(b + 3);
}

// Búsquedas y respuesta con 🔄
h = cuerpo(h, 'function _buildPinCaption(query, item) {', `function _buildPinCaption(query, item) {
    return require('./pin_info').captionPin(item, query);
}
`);

// Links de video
h = cambiar(h, "return { tipo: 'video', url: result.contentUrl, titulo: result.name || '' };",
    `return { tipo: 'video', url: result.contentUrl, titulo: result.name || '', extra: {
            tipo: 'video', titulo: result.name, descripcion: result.description,
            autor: result.creator?.name, fecha: result.uploadDate,
        } };`);
h = cambiar(h, 'const { tipo, url: mediaUrl, titulo } = await _descargarPinCheerio(url);',
    'const { tipo, url: mediaUrl, extra } = await _descargarPinCheerio(url);');
h = cambiar(h, "const caption = `◈ *Pinterest*${titulo ? `\\n◇ ${titulo}` : ''}`;",
    `const { resolverPinIt, fetchPinInfo } = require('./pinterest');
        const id = String(await resolverPinIt(url)).match(/\\/pin\\/(\\d+)/)?.[1];
        const detalle = id ? await fetchPinInfo(id) : null;
        const datos = { ...extra };
        for (const [k, v] of Object.entries(detalle || {})) {
            if (v && k !== 'tipo') datos[k] = v;
        }
        const caption = require('./pin_info').captionPin(datos);`);

// Más datos de cada pin
p = cambiar(p, "createdAt  : p.createdAt || '',", `createdAt  : p.createdAt || '',
        likes      : Object.values(p.reactionCounts || p.aggregatedPinData?.reactionCounts || {}).reduce((a, b) => a + Number(b || 0), 0) || p.totalReactionCount || undefined,`);
p = cambiar(p, "urlPin: item.id ? `https://www.pinterest.com/pin/${item.id}/` : null,", `urlPin: item.id ? \`https://www.pinterest.com/pin/\${item.id}/\` : null,
            descripcion: (item.description || '').trim(),
            autor : item.pinner?.full_name || item.pinner?.username || '',
            likes : Object.values(item.reaction_counts || {}).reduce((a, b) => a + Number(b || 0), 0) || undefined,
            fecha : item.created_at || '',`);
p = cuerpo(p, 'function formatearInfoPin(info, incluirTipo = true) {', `function formatearInfoPin(info, incluirTipo = true) {
    return require('./pin_info').captionPin(incluirTipo ? info : { ...info, tipo: '' });
}
`);

fs.copyFileSync('src/handler.js', 'src/handler.js.antes_info');
fs.copyFileSync('src/pinterest.js', 'src/pinterest.js.antes_info');
fs.writeFileSync('src/handler.js', h);
fs.writeFileSync('src/pinterest.js', p);
console.log('Listo');
