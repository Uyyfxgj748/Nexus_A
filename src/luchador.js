// Luchadores del harem: elegir, entrenar y mejorar
const { getUsuario, guardarUsuario } = require('./database');
const { tarjeta, imagenPersonaje, enviar } = require('./imagenes_juego');

const NIVEL_MAX = 50;
const CADA_ENTRENO = 2 * 60 * 60 * 1000;
const PAGADAS_POR_DIA = 3;
const STATS = { ataque: '⟡ Ataque', defensa: '☾ Defensa', vida: '♡ Vida' };

const limpiar = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const nivelDe = p => p.ataque + p.defensa + p.vida;
const precioDe = p => 1000 * (nivelDe(p) + 1);
const entrenosDe = p => 4 + Math.floor(nivelDe(p) / 8);
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

function harem(u, jid) {
    return [...(u.haremGrupo?.[jid] || []), ...(u.harem || [])]
        .map(p => typeof p === 'string' ? { nombre: p } : p)
        .filter(p => p && p.nombre);
}
const clave = p => String(p.id || limpiar(p.nombre));

function datos(u, jid) {
    u.luchadores = u.luchadores || {};
    u.luchadores[jid] = u.luchadores[jid] || { activo: null, personajes: {} };
    return u.luchadores[jid];
}

// Devuelve el luchador activo solo si sigue en el harem
function activo(u, jid) {
    const d = datos(u, jid);
    const enHarem = d.activo && harem(u, jid).find(p => clave(p) === d.activo);
    const p = enHarem && d.personajes[d.activo];
    if (!p) return null;
    // El nombre y la serie siempre como salen en el harem
    p.nombre = enHarem.nombre;
    p.serie = enHarem.serie || p.serie || '';
    return p;
}

function ficha(p) {
    const avance = nivelDe(p) >= NIVEL_MAX ? 'Nivel máximo' : `Siguiente mejora: ${precioDe(p).toLocaleString('es-CO')} nexcoins`;
    const lineas = Object.entries(STATS).map(([s, n]) => `${n}: *${p[s]}*  (entreno ${p.progreso[s] || 0}/${entrenosDe(p)})`);
    return tarjeta(p.nombre, [...(p.serie ? [`❦ ${p.serie}`] : []), `✧ Nivel ${nivelDe(p)}/${NIVEL_MAX}`, ...lineas], avance, true);
}

async function cmdLuchador(sock, jid, senderJid, comando, args) {
    const decir = text => sock.sendMessage(jid, { text: text.startsWith('꒰') || text.includes('\n꒰') ? text : `✧ ${text}` });
    if (!jid.endsWith('@g.us')) return decir('Los luchadores solo funcionan en grupos.');
    const u = getUsuario(senderJid);
    const d = datos(u, jid);
    const texto = limpiar([].concat(args || []).join(' '));

    if (comando === 'elegirchar') {
        if (require('./jefe').hayJefe(jid)) return decir('No puedes cambiar de luchador mientras hay un jefe vivo.');
        if (!texto) return decir('Usa: #elegirchar <nombre del personaje de tu harem>');
        const lista = harem(u, jid);
        const exactos = lista.filter(p => limpiar(p.nombre) === texto);
        const hallados = exactos.length ? exactos : lista.filter(p => limpiar(p.nombre).includes(texto));
        const nombres = [...new Set(hallados.map(p => p.nombre))];
        if (!nombres.length) return decir('Ese personaje no está en tu harem de este grupo.');
        if (nombres.length > 1) return decir('Hay varios, escribe el nombre completo:\n' + nombres.slice(0, 10).join('\n'));
        const k = clave(hallados[0]);
        d.personajes[k] = d.personajes[k] || { nombre: hallados[0].nombre, ataque: 0, defensa: 0, vida: 0, progreso: {} };
        d.activo = k;
        d.personajes[k].serie = hallados[0].serie || '';
        guardarUsuario(senderJid, u);
        return enviar(sock, jid, ficha(d.personajes[k]), await imagenPersonaje(d.personajes[k]));
    }

    const p = activo(u, jid);
    if (!p) return decir('No tienes un luchador en tu harem. Usa: #elegirchar <nombre>');
    if (comando === 'mychar') return enviar(sock, jid, ficha(p), await imagenPersonaje(p));

    if (!Object.hasOwn(STATS, texto)) return decir(`Usa: #${comando} ataque | defensa | vida`);
    if (nivelDe(p) >= NIVEL_MAX) return decir(`${p.nombre} ya está al nivel máximo.`);

    if (comando === 'trainchar') {
        const falta = (d.ultimoEntreno || 0) + CADA_ENTRENO - Date.now();
        if (falta > 0) return decir(`Podrás entrenar en ${Math.ceil(falta / 60000)} min.`);
        d.ultimoEntreno = Date.now();
        p.progreso[texto] = (p.progreso[texto] || 0) + 1;
        const subio = p.progreso[texto] >= entrenosDe(p);
        if (subio) {
            p.progreso[texto] = 0;
            p[texto] += 1;
        }
        guardarUsuario(senderJid, u);
        return enviar(sock, jid, (subio ? `✧ ¡Subió ${STATS[texto]}!` : '✧ Entrenamiento completado.') + '\n\n' + ficha(p), await imagenPersonaje(p));
    }

    // mejorarchar
    if (d.dia !== hoy()) {
        d.dia = hoy();
        d.pagadas = 0;
    }
    if (d.pagadas >= PAGADAS_POR_DIA) return decir(`Ya usaste tus ${PAGADAS_POR_DIA} mejoras pagadas de hoy.`);
    const precio = precioDe(p);
    if (!(u.monedas >= precio)) return decir(`Necesitas ${precio.toLocaleString('es-CO')} nexcoins en mano.`);
    u.monedas -= precio;
    p[texto] += 1;
    d.pagadas += 1;
    guardarUsuario(senderJid, u);
    return enviar(sock, jid, `✧ Mejora comprada (${d.pagadas}/${PAGADAS_POR_DIA} hoy).\n\n` + ficha(p), await imagenPersonaje(p));
}

module.exports = { cmdLuchador, activo };
