const fs = require('fs');
function cambiar(archivo, buscar, poner) {
    const s = fs.readFileSync(archivo, 'utf8');
    if (s.includes(buscar) === false) throw new Error('No encontré "' + buscar + '" en ' + archivo);
    fs.writeFileSync(archivo, s.replace(buscar, () => poner));
}
if (fs.readFileSync('src/handler.js', 'utf8').includes('cmdLuchador')) {
    console.log('Ya estaba instalado');
    process.exit(0);
}
cambiar('src/handler.js', "case 'eventoson': {", `case 'elegirchar': case 'mychar': case 'trainchar': case 'mejorarchar': {
                const { cmdLuchador } = require('./luchador');
                await cmdLuchador(sockR, jid, senderJid, cmd, args);
                break;
            }
            case 'eventoson': {`);
cambiar('src/permisos.js', "'loot',", "'loot', 'elegirchar', 'mychar', 'trainchar', 'mejorarchar',");
console.log('Listo');
