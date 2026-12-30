const fs = require('fs');
const path = require('path');

const handlerPath = path.join(__dirname, 'src', 'handler.js');
const backupPath = path.join(__dirname, 'src', 'handler.js.bak_pin_video');
const backup2 = path.join(__dirname, 'src', 'handler.js.bak_pin');

console.log('Buscando backup...');
let restored = false;
if (fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, handlerPath);
    console.log('Restaurado desde handler.js.bak_pin_video');
    restored = true;
} else if (fs.existsSync(backup2)) {
    fs.copyFileSync(backup2, handlerPath);
    console.log('Restaurado desde handler.js.bak_pin');
    restored = true;
}

if (!restored) {
    console.log('No se encontró backup. Descarga el handler original de GitHub:');
    console.log('curl -o src/handler.js https://raw.githubusercontent.com/Uyyfxgj748/Nexus_A/main/src/handler.js');
    process.exit(1);
}

console.log('\\nArchivo restaurado. Reinicia el bot: pm2 restart nexus-bot');
console.log('Luego avísame y te paso un parche más simple y seguro.');
