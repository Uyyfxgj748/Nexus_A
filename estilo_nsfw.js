const fs = require('fs');
const f = 'src/admin.js';
const s = fs.readFileSync(f, 'utf8');
const inicio = s.indexOf('async function cmdToggleNsfw(');
const a = s.indexOf('const texto = g.nsfw', inicio);
const fin = 'await sock.sendMessage(jid, { text: texto });';
const b = s.indexOf(fin, a);
if (inicio < 0 || a < 0 || b < 0) throw new Error('No encontré el mensaje de #nsfw');
const nuevo = `const texto = require('./imagenes_juego').tarjeta('NSFW', g.nsfw
        ? ['♡ Estado: *activado*', '✧ Comandos +18 disponibles en este grupo']
        : ['☾ Estado: *desactivado*', '✧ Comandos +18 no disponibles en este grupo']);
    `;
fs.copyFileSync(f, f + '.antes_nsfw');
fs.writeFileSync(f, s.slice(0, a) + nuevo + s.slice(b));
console.log('Listo');
