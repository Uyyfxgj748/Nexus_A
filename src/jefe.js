// Jefe grupal (raid)
const path = require('path');
const fs = require('fs-extra');
const { getUsuario, guardarUsuario, cargarUsuarios, getGrupo } = require('./database');
const { activo } = require('./luchador');

const RUTA = path.join(__dirname, '../data/jefes.json');
const DURACION = 2 * 60 * 60 * 1000;
const CADA_GOLPE = 10 * 60 * 1000;
const PREMIO_POR_JUGADOR = 8000;
const CONSUELO = 500;
const NOMBRES = ['Dragón del Vacío', 'Rey Demonio', 'Titán de Hierro', 'Hidra Carmesí', 'Bruja del Eclipse'];

const leer = () => { try { return fs.readJsonSync(RUTA); } catch { return {}; } };
const guardar = d => fs.writeJsonSync(RUTA, d);
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const num = n => Math.round(n).toLocaleString('es-CO');
const hayJefe = jid => Boolean(leer()[jid]?.jefe && Date.now() < leer()[jid].jefe.expira);

function vidaInicial(jid) {
    const semana = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const ataques = Object.values(cargarUsuarios())
        .map(u => u.luchadores?.[jid])
        .filter(d => d && (d.ultimoEntreno > semana || d.ultimoGolpe > semana))
        .map(d => d.personajes[d.activo]?.ataque || 0);
    const jugadores = Math.max(3, ataques.length);
    const media = ataques.reduce((a, b) => a + b, 0) / (ataques.length || 1);
    return Math.round(jugadores * (20 + media * 4) * 6);
}

async function terminar(sock, jid, ganado) {
    const todo = leer();
    const j = todo[jid]?.jefe;
    if (!j) return;
    todo[jid].jefe = null;
    guardar(todo);
    const orden = Object.entries(j.jugadores).sort((a, b) => b[1].dano - a[1].dano);
    const total = orden.reduce((s, [, p]) => s + p.dano, 0);
    const lineas = orden.map(([id, p], i) => {
        const premio = ganado ? Math.round(PREMIO_POR_JUGADOR * orden.length * p.dano / total) : CONSUELO;
        const u = getUsuario(id);
        u.monedas = (u.monedas || 0) + premio;
        guardarUsuario(id, u);
        return `${i + 1}. @${id.split('@')[0]}: ${num(p.dano)} de daño, +${num(premio)}`;
    });
    const titulo = ganado ? `🏆 *¡${j.nombre} cayó!*` : `💨 *${j.nombre} escapó*`;
    await sock.sendMessage(jid, { text: `${titulo}\n\n${lineas.join('\n') || 'Nadie lo atacó.'}`, mentions: orden.map(([id]) => id) });
}

async function revisar(sock, jid) {
    const j = leer()[jid]?.jefe;
    if (j && Date.now() >= j.expira) await terminar(sock, jid, false);
}

async function iniciarJefe(sock, jid) {
    await revisar(sock, jid);
    if (hayJefe(jid)) return false;
    const todo = leer();
    const vida = vidaInicial(jid);
    const nombre = NOMBRES[Math.floor(Math.random() * NOMBRES.length)];
    todo[jid] = { ...todo[jid], jefe: { nombre, vida, max: vida, expira: Date.now() + DURACION, jugadores: {} } };
    guardar(todo);
    setTimeout(() => revisar(sock, jid).catch(() => {}), DURACION + 1000);
    await sock.sendMessage(jid, { text: `👹 *¡APARECIÓ ${nombre.toUpperCase()}!*\n\n❤️ Vida: ${num(vida)}\n⏰ Tienen 2 horas\n\nElige tu luchador con #elegirchar y ataca con #golpear` });
    return true;
}

async function cmdForzarJefe(sock, jid, esDueno) {
    const decir = text => sock.sendMessage(jid, { text });
    if (!jid.endsWith('@g.us')) return decir('El jefe solo aparece en grupos.');
    if (getGrupo(jid).eventosHabilitados !== true) return decir('Primero activa los eventos con #eventoson');
    await revisar(sock, jid);
    if (hayJefe(jid)) return decir('Ya hay un jefe vivo. Míralo con #jefe');
    if (!esDueno) {
        const todo = leer();
        if (todo[jid]?.diaAdmin === hoy()) return decir('Los admins ya activaron el jefe hoy en este grupo.');
        todo[jid] = { ...todo[jid], diaAdmin: hoy() };
        guardar(todo);
    }
    await iniciarJefe(sock, jid);
}

async function cmdJefe(sock, jid, senderJid, comando) {
    const decir = text => sock.sendMessage(jid, { text });
    await revisar(sock, jid);
    const todo = leer();
    const j = todo[jid]?.jefe;
    if (!j) return decir('No hay ningún jefe ahora.');

    if (comando === 'jefe') {
        const orden = Object.entries(j.jugadores).sort((a, b) => b[1].dano - a[1].dano).slice(0, 10);
        const top = orden.map(([id, p], i) => `${i + 1}. @${id.split('@')[0]}: ${num(p.dano)}`).join('\n');
        const texto = `👹 *${j.nombre}*\n❤️ ${num(j.vida)}/${num(j.max)}\n⏰ ${Math.ceil((j.expira - Date.now()) / 60000)} min\n\n${top || 'Nadie ha atacado.'}`;
        return sock.sendMessage(jid, { text: texto, mentions: orden.map(([id]) => id) });
    }

    const u = getUsuario(senderJid);
    const p = activo(u, jid);
    if (!p) return decir('Primero elige tu luchador con #elegirchar <nombre>');
    const vidaMax = 100 + p.vida * 20;
    const yo = j.jugadores[senderJid] || { dano: 0, vida: vidaMax, listo: 0 };
    if (Date.now() < yo.listo) return decir(`Tu luchador puede golpear en ${Math.ceil((yo.listo - Date.now()) / 60000)} min.`);

    const dano = Math.min(j.vida, Math.round((20 + p.ataque * 4) * (0.85 + Math.random() * 0.3)));
    const recibido = Math.max(5, Math.round(25 + Math.random() * 15) - p.defensa);
    j.vida -= dano;
    yo.dano += dano;
    yo.vida -= recibido;
    const cayo = yo.vida <= 0;
    yo.listo = Date.now() + (cayo ? 3 : 1) * CADA_GOLPE;
    if (cayo) yo.vida = vidaMax;
    j.jugadores[senderJid] = yo;
    guardar(todo);

    u.luchadores[jid].ultimoGolpe = Date.now();
    guardarUsuario(senderJid, u);

    await decir(`⚔️ *${p.nombre}* hizo ${num(dano)} de daño y recibió ${recibido}.\n` +
        (cayo ? '💫 Quedó noqueado: espera 30 min.\n' : `❤️ Tu vida: ${yo.vida}/${vidaMax}\n`) +
        `👹 Jefe: ${num(j.vida)}/${num(j.max)}`);
    if (j.vida <= 0) await terminar(sock, jid, true);
}

module.exports = { iniciarJefe, cmdForzarJefe, cmdJefe, hayJefe };
