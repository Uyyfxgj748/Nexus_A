const fs = require('fs');
function cambiar(archivo, buscar, poner) {
    const s = fs.readFileSync(archivo, 'utf8');
    if (s.includes(buscar) === false) throw new Error('No encontré "' + buscar + '" en ' + archivo);
    fs.writeFileSync(archivo, s.replace(buscar, () => poner));
}
if (fs.readFileSync('src/handler.js', 'utf8').includes('cmdForzarJefe')) {
    console.log('Ya estaba instalado');
    process.exit(0);
}
cambiar('src/handler.js', 'await cmdForzarEvento(sockR, jid,', `if ([].concat(args || []).join(' ').toLowerCase().trim() === 'jefe') {
                    await require('./jefe').cmdForzarJefe(sockR, jid, isOwner(senderJid) || isSuperOwner(senderJid));
                    break;
                }
                await cmdForzarEvento(sockR, jid,`);
cambiar('src/handler.js', "case 'eventoson': {", `case 'jefe': case 'golpear': {
                await require('./jefe').cmdJefe(sockR, jid, senderJid, cmd);
                break;
            }
            case 'eventoson': {`);
cambiar('src/permisos.js', "'loot',", "'loot', 'jefe', 'golpear',");
cambiar('src/luchador.js', "if (comando === 'elegirchar') {", `if (comando === 'elegirchar') {
        if (require('./jefe').hayJefe(jid)) return decir('No puedes cambiar de luchador mientras hay un jefe vivo.');`);
// 1 de cada 5 eventos aleatorios es un jefe
cambiar('src/extras.js', 'if (eventoActual) return;', `if (eventoActual) return;

        if (Math.random() < 0.2) {
            for (const [gid, g] of Object.entries(obtenerGrupos())) {
                if (g.botActivo === false || g.eventosHabilitados !== true) continue;
                try { await require('./jefe').iniciarJefe(sock, gid); } catch (e) { console.log('[Jefe]', e.message); }
                await new Promise(r => setTimeout(r, 3000));
            }
            return;
        }`);
console.log('Listo');
