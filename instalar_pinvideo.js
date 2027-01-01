const fs = require('fs');
function cambiar(archivo, buscar, poner) {
    const s = fs.readFileSync(archivo, 'utf8');
    if (s.includes(buscar) === false) throw new Error('No encontré "' + buscar + '" en ' + archivo);
    fs.writeFileSync(archivo, s.replace(buscar, () => poner));
}
if (fs.readFileSync('src/handler.js', 'utf8').includes("case 'pinvideo'")) {
    console.log('Ya estaba instalado');
    process.exit(0);
}
cambiar('src/handler.js', "case 'pin': case 'pinterest':", `case 'pinvideo': {
                const consulta = [].concat(args || []).join(' ').trim();
                if (!consulta) { await sockR.sendMessage(jid, { text: 'Usa: #pinvideo <búsqueda>' }); break; }
                await sockR.sendMessage(jid, { text: '⌕ Buscando video...' });
                try {
                    const link = await require('./pinvideo').buscarVideoPin(consulta, jid);
                    if (!link) { await sockR.sendMessage(jid, { text: '✧ No encontré videos para esa búsqueda.' }); break; }
                    await _manejarDescargaPin(sockR, jid, link);
                } catch (e) {
                    console.log('[PINVIDEO]', e.message);
                    await sockR.sendMessage(jid, { text: '✧ No pude buscar el video, intenta de nuevo.' });
                }
                break;
            }
            case 'pin': case 'pinterest':`);
cambiar('src/permisos.js', "'loot',", "'loot', 'pinvideo',");
console.log('Listo');
