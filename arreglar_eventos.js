const fs = require('fs');
function cambiar(archivo, buscar, poner) {
    const s = fs.readFileSync(archivo, 'utf8');
    if (s.includes(buscar) === false) throw new Error('No encontré "' + buscar + '" en ' + archivo);
    fs.writeFileSync(archivo, s.replace(buscar, () => poner));
}
const extras = 'src/extras.js';
if (fs.readFileSync(extras, 'utf8').includes('cmdForzarEvento')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}

// 1. Encender el programador y dejar los grupos apagados por defecto
const estado = fs.readFileSync('src/botState.js', 'utf8');
fs.writeFileSync('src/botState.js', estado.replace(/eventosActivos:\s*false/, 'eventosActivos: true'));
cambiar('src/database.js', 'eventosHabilitados: true', 'eventosHabilitados: false');
cambiar(extras, 'if (g.eventosHabilitados === false) continue;', 'if (g.eventosHabilitados !== true) continue;');
const grupos = JSON.parse(fs.readFileSync('data/grupos.json', 'utf8'));
fs.copyFileSync('data/grupos.json', 'data/grupos.json.antes_eventos');
for (const g of Object.values(grupos)) g.eventosHabilitados = false;
fs.writeFileSync('data/grupos.json', JSON.stringify(grupos, null, 2));

// 2. Comando #forzarevento
cambiar(extras, 'async function cmdEventosCatalogo(', `async function cmdForzarEvento(sock, jid, tipo) {
    if (getGrupo(jid).eventosHabilitados !== true) {
        return sock.sendMessage(jid, { text: 'Primero activa los eventos con #eventoson' });
    }
    if (obtenerEventoActivo()) {
        return sock.sendMessage(jid, { text: 'Ya hay un evento activo. Míralo con #evento' });
    }
    const pedido = (tipo || '').toLowerCase();
    const evento = pedido
        ? EVENTOS_CATALOGO.find(e => e.tipo === pedido)
        : EVENTOS_CATALOGO[Math.floor(Math.random() * EVENTOS_CATALOGO.length)];
    if (!evento) {
        return sock.sendMessage(jid, { text: 'No existe ese evento. Opciones: ' + EVENTOS_CATALOGO.map(e => e.tipo).join(', ') });
    }
    const ahora = Date.now();
    fs.writeJsonSync(EVENT_PATH, { ...evento, inicio: ahora, expira: ahora + evento.duracion * 60 * 1000 });
    invalidarCacheEvento();
    if (evento.tipo === 'amnistia') aplicarAmnistia();
    await sock.sendMessage(jid, { text: evento.emoji + ' *¡EVENTO ACTIVADO!*\\n\\n*' + evento.nombre + '*\\n\\n' + evento.descripcion + '\\n\\nDuración: ' + evento.duracion + ' min' });
}

async function cmdEventosCatalogo(`);
cambiar(extras, 'iniciarSchedulerEventos,', 'iniciarSchedulerEventos, cmdForzarEvento,');

const handler = 'src/handler.js';
cambiar(handler, 'obtenerEventoActivo, invalidarCacheEvento\n', 'obtenerEventoActivo, invalidarCacheEvento, cmdForzarEvento\n');
cambiar(handler, "case 'eventoson': {", `case 'forzarevento': case 'activarevento': {
                if (!isOwner(senderJid) && !isSuperOwner(senderJid) && !(esGrupo && esAdmin(groupMetadata, senderJid))) {
                    await sockR.sendMessage(jid, { text: 'Solo admins u owners pueden activar eventos.' }); break;
                }
                await cmdForzarEvento(sockR, jid, Array.isArray(args) ? args[0] : String(args || '').split(' ')[0]);
                break;
            }
            case 'eventoson': {`);
cambiar('src/permisos.js', "'loot', 'evento',", "'loot', 'forzarevento', 'activarevento', 'evento',");
console.log('Listo');
