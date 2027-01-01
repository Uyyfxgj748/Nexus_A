const fs = require('fs');
const f = 'src/handler.js';
const s = fs.readFileSync(f, 'utf8');
if (s.includes('PIN_HELPER')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
const a = s.indexOf('const caption = `◈ *Pinterest*${titulo');
const finTexto = "◇ ${titulo}` : ''}`;";
const b = s.indexOf(finTexto, a);
const marca = s.lastIndexOf('\n', s.indexOf('async function _manejarDescargaPin('));
if (a < 0 || b < 0 || marca < 0) throw new Error('No encontré la parte dañada');

const correcto = "if (tipo !== 'video') throw new Error('sin video, se revisa con el otro método');\n" +
    "        const caption = `◈ *Pinterest*${titulo ? `\\n◇ ${titulo}` : ''}`;";

const helper = `
// PIN_HELPER: deja el video en un formato que WhatsApp reproduce
async function _fixVideoForWhatsApp(buffer) {
    const fsx = require('fs-extra');
    const ruta = require('path');
    const run = require('util').promisify(require('child_process').execFile);
    const dir = await fsx.mkdtemp(ruta.join(require('os').tmpdir(), 'pinvid-'));
    const entrada = ruta.join(dir, 'in.mp4');
    const salida = ruta.join(dir, 'out.mp4');
    try {
        await fsx.writeFile(entrada, buffer);
        await run('ffmpeg', ['-y', '-i', entrada,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p',
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', salida], { timeout: 180000 });
        return await fsx.readFile(salida);
    } catch (e) {
        console.error('[PIN-VIDEO] ffmpeg falló:', e.message.split('\\n')[0]);
        return buffer;
    } finally {
        await fsx.remove(dir).catch(() => {});
    }
}
`;

let nuevo = s.slice(0, a) + correcto + s.slice(b + finTexto.length);
nuevo = nuevo.slice(0, marca) + '\n' + helper + nuevo.slice(marca);
fs.copyFileSync(f, f + '.antes_pin');
fs.writeFileSync(f, nuevo);
console.log('Listo');
