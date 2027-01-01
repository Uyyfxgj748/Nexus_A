const fs = require('fs');
const f = 'src/pinterest.js';
let s = fs.readFileSync(f, 'utf8');
if (s.includes('PIN_VIDEO')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
function cambiar(buscar, poner) {
    if (s.includes(buscar) === false) throw new Error('No encontré: ' + buscar);
    s = s.replace(buscar, () => poner);
}
fs.copyFileSync(f, f + '.antes_video');

// 1. Aceptar links con subdominio de país (es.pinterest.com, br.pinterest.com...)
cambiar('(?:(?:www|co|m)\\.)?', '(?:(?:www|m|[a-z]{2})\\.)?');

// 2. PIN_VIDEO: si el pin es un video, no devolver la miniatura como imagen
cambiar('if (info?.imgUrl) {', "if (info?.imgUrl && info.tipo !== 'video') { // PIN_VIDEO");

// 3. Videos que vienen en otra parte de los datos (pines tipo historia)
cambiar("const esVideo     = !!(videoUrl || p.isVideo);", `if (!videoUrl) {
        const mp4 = JSON.stringify(p).match(/https:[^"]+?pinimg\\.com[^"]+?\\.mp4/);
        if (mp4) videoUrl = mp4[0].replace(/\\\\/g, '');
    }

    const esVideo     = !!(videoUrl || p.isVideo);`);

fs.writeFileSync(f, s);
console.log('Listo');
