/**
 * messageRouter.js — Lógica de despacho de mensajes entrantes, compartida
 * entre el socket principal (index.js) y cada socket de Sub-Bot (subbots.js).
 *
 * Por qué existe este archivo:
 * Antes esta lógica vivía inline dentro del listener 'messages.upsert' de
 * index.js. Cuando se agregaron los Sub-Bots, cada socket de sub-bot necesita
 * exactamente las mismas validaciones (gates de chatHabilitado, mantenimiento,
 * onlyadmin, mutebot, etc.) que el bot principal — de lo contrario un sub-bot
 * podría saltarse restricciones que el bot principal respeta. Centralizarlo
 * aquí garantiza que ambos casos usen el mismo código, sin duplicar el gate.
 */

const { registrarContacto, registrarParticipantes, resolverJid, getLidMap } = require('./lidResolver');
const { migrarCuentasLid } = require('./database');
const { isOwner, isSuperOwner } = require('./owners');
const { getGrupo } = require('./database');
const { esAdmin, esMuteadoBot } = require('./admin');
const { manejarMensaje, getBotActivo, getModoMantenimiento, getMensajeMantenimiento } = require('./handler');
const { manejarMensajePersonajes } = require('./personajes');

// Cola por chat + límite de concurrencia por socket.
// Mantiene el orden de comandos dentro de cada chat y evita que una ráfaga
// de grupos dispare trabajo ilimitado en el mismo proceso.
const commandQueueState = new WeakMap();
const MAX_COMMANDS_CONCURRENTES = 8;

function obtenerEstadoCola(sock) {
    let state = commandQueueState.get(sock);
    if (!state) {
        state = { queues: new Map(), active: 0, waiters: [] };
        commandQueueState.set(sock, state);
    }
    return state;
}

async function ejecutarConLimite(sock, tarea) {
    const state = obtenerEstadoCola(sock);
    if (state.active < MAX_COMMANDS_CONCURRENTES) {
        state.active++;
    } else {
        // La plaza se transfiere directamente al siguiente en espera.
        // No se incrementa active al despertar, porque la plaza ya está reservada.
        await new Promise(resolve => state.waiters.push(resolve));
    }
    try {
        return await tarea();
    } finally {
        const siguiente = state.waiters.shift();
        if (siguiente) siguiente();
        else state.active--;
    }
}

function encolarComando(sock, msg, tarea) {
    const state = obtenerEstadoCola(sock);
    const chatJid = msg.key?.remoteJid || msg.key?.participant || 'chat-desconocido';
    const anterior = state.queues.get(chatJid) || Promise.resolve();

    // Un fallo previo no debe bloquear permanentemente la cola del chat.
    const actual = anterior
        .catch(() => {})
        .then(() => ejecutarConLimite(sock, tarea));

    state.queues.set(chatJid, actual);
    const limpiar = () => {
        if (state.queues.get(chatJid) === actual) state.queues.delete(chatJid);
    };
    actual.then(limpiar, limpiar);
    return actual;
}

// Caché de metadatos por socket: evita consultar groupMetadata en cada mensaje.
// Se invalida cuando cambian participantes o datos del grupo y usa TTL como respaldo.
const groupMetaState = new WeakMap();
const GROUP_META_TTL_MS = 60 * 1000;
const GROUP_META_MAX_ENTRIES = 500;

function obtenerEstadoMeta(sock) {
    let state = groupMetaState.get(sock);
    if (state) return state;

    state = { cache: new Map(), pending: new Map(), listenersReady: false };
    groupMetaState.set(sock, state);

    if (sock.ev?.on && !state.listenersReady) {
        state.listenersReady = true;
        sock.ev.on('group-participants.update', ({ id } = {}) => {
            if (id) state.cache.delete(id);
        });
        sock.ev.on('groups.update', (updates = []) => {
            for (const update of updates) {
                if (update?.id) state.cache.delete(update.id);
            }
        });
    }
    return state;
}

async function obtenerGroupMetadata(sock, groupJid) {
    const state = obtenerEstadoMeta(sock);
    const now = Date.now();
    const cached = state.cache.get(groupJid);
    if (cached && now - cached.ts < GROUP_META_TTL_MS) return cached.meta;

    // Compartir una única petición si llegan varios mensajes del mismo grupo juntos.
    if (state.pending.has(groupJid)) return state.pending.get(groupJid);

    const pending = Promise.resolve()
        .then(() => sock.groupMetadata(groupJid))
        .then(meta => {
            if (meta) {
                state.cache.set(groupJid, { meta, ts: Date.now() });
                if (state.cache.size > GROUP_META_MAX_ENTRIES) {
                    const oldestKey = state.cache.keys().next().value;
                    if (oldestKey) state.cache.delete(oldestKey);
                }
            }
            return meta || null;
        })
        .finally(() => state.pending.delete(groupJid));

    state.pending.set(groupJid, pending);
    return pending;
}

// Comandos que pertenecen al módulo de personajes/gacha — deben pasar por
// manejarMensajePersonajes() en lugar de manejarMensaje().
const comandosPersonajes = [
    'roll', 'rw', 'rollwaifu',
    'harem', 'waifus', 'claims',
    'deletewaifu', 'delwaifu', 'delchar',
    'givechar', 'givewaifu', 'regalar',
    'giveallharem',
    'sell', 'vender',
    'removesale', 'removerventa',
    'haremshop', 'tiendawaifus', 'wshop',
    'trade', 'intercambiar',
    'accepttrade', 'aceptartrade', 'confirmtrade',
    'canceltrade', 'cancelartrade', 'rejecttrade', 'rechazartrade',
    'gachainfo', 'ginfo', 'infogacha',
    'charimage', 'waifuimage', 'cimage', 'wimage',
    'charinfo', 'winfo', 'waifuinfo',
    'charvideo', 'waifuvideo', 'cvideo', 'wvideo',
    'waifusboard', 'waifustop', 'topwaifus', 'wtop',
    'favoritetop', 'favtop',
    'serieinfo', 'ainfo', 'animeinfo',
    'serielist', 'slist', 'animelist',
    'vote', 'votar',
    'setclaimmsg', 'setclaim',
    'delclaimmsg',
    'setmessageclaim', 'setgroupclaim',
    'delmessageclaim', 'delgroupclaim',
    'buyshop', 'comprarshop', 'bshop', 'buychar', 'buyc',
    'claim', 'c', 'reclamar',
    'coleccion', 'colección', 'catalog', 'catalogo', 'colec',
    'addchar', 'addwaifu', 'darharem',
    'removechar', 'quitarchar', 'delchar',
    'deleteharem', 'haremdel', 'borrarharem', 'clearharem',
    'fixdupe'
];

/**
 * Extrae el texto y el comando base (sin sufijo numérico) de un mensaje,
 * sin aplicar ningún gate. Usado por subbots.js para llevar estadísticas
 * de uso sin duplicar el parseo de texto.
 */
function extraerComando(msg) {
    const texto = (
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text || ''
    ).trim();
    const comando = texto.startsWith('#')
        ? texto.slice(1).split(' ')[0].toLowerCase().replace(/\d+$/, '')
        : '';
    return { texto, comando };
}

/**
 * Procesa un único mensaje entrante para el socket dado (principal o sub-bot).
 * Contiene exactamente el mismo gate que index.js usaba inline.
 */
async function procesarMensajeEntranteInterno(sock, msg) {
    try {
        // Ignorar mensajes de estado
        if (msg.key.remoteJid === 'status@broadcast') return;

        // Ignorar protocolMessages (edits, deletes, reactions, etc.)
        if (msg.message?.protocolMessage) return;
        if (msg.message?.reactionMessage)  return;
        if (msg.message?.pollUpdateMessage) return;

        // Permitir mensajes propios solo si son comandos (#)
        if (msg.key.fromMe) {
            const textoPropio = (
                msg.message?.conversation ||
                msg.message?.extendedTextMessage?.text || ''
            ).trim();
            if (!textoPropio.startsWith('#')) return;
        }

        // PARES_LID: cada mensaje trae el @lid y el número; se guardan y se fusionan
        let parNuevo = false;
        for (const [a, b] of [[msg.key.participant, msg.key.participantAlt], [msg.key.remoteJid, msg.key.remoteJidAlt]]) {
            if (a && b) {
                const lid = a.endsWith('@lid') ? a : b;
                if (registrarContacto({ id: lid === a ? b : a, lid })) parNuevo = true;
            }
        }
        // MENCIONES_LID: pedirle a Baileys el número de los etiquetados o citados
        const ctx = msg.message?.extendedTextMessage?.contextInfo;
        for (const lid of [...(ctx?.mentionedJid || []), ctx?.participant]) {
            if (lid && lid.endsWith('@lid') && resolverJid(lid) === lid) {
                try {
                    const tel = await sock.signalRepository?.lidMapping?.getPNForLID(lid);
                    if (tel && registrarContacto({ id: tel, lid })) parNuevo = true;
                    console.log('[LID] mención', lid, tel || 'sin número');
                } catch (e) { console.log('[LID] error', e.message); }
            }
        }
        if (parNuevo) migrarCuentasLid(getLidMap());

        let groupMetadata = null;
        if (msg.key.remoteJid?.endsWith('@g.us')) {
            try {
                groupMetadata = await obtenerGroupMetadata(sock, msg.key.remoteJid);
                if (groupMetadata?.participants?.length) {
                    const nuevos = registrarParticipantes(groupMetadata.participants);
                    if (nuevos > 0) {
                        migrarCuentasLid(getLidMap());
                    }
                }
            } catch {}
        }

        const texto = (
            msg.message?.conversation ||
            msg.message?.extendedTextMessage?.text || ''
        ).trim();

        const comando = texto.startsWith('#')
            ? texto.slice(1).split(' ')[0].toLowerCase()
            : '';

        const comandoBase = comando.replace(/\d+$/, '');

        if (comandosPersonajes.includes(comandoBase)) {
            // ── Gate global para comandos gacha — MISMAS restricciones que manejarMensaje ─
            const jidG     = msg.key.remoteJid;
            const esGrupoG = jidG?.endsWith('@g.us');

            const senderRawG = msg.key.fromMe
                ? (sock.user?.id || '').replace(/:\d+@/, '@')
                : esGrupoG
                    ? (msg.key.participant || jidG).replace(/:\d+@/, '@')
                    : jidG.replace(/:\d+@/, '@');
            const senderG = resolverJid(senderRawG);

            if (!isSuperOwner(senderG)) {
                const chatDataG = getGrupo(jidG);
                if (!chatDataG.chatHabilitado) return;
            }

            if (!getBotActivo()) {
                await sock.sendMessage(jidG, { text: '⚠️ El bot está apagado. Solo el owner puede activarlo con *#on*.' });
                return;
            }

            if (getModoMantenimiento() && !isOwner(senderG)) {
                await sock.sendMessage(jidG, { text: getMensajeMantenimiento() });
                return;
            }

            if (esGrupoG && getGrupo(jidG)?.botActivo === false && !isOwner(senderG)) {
                await sock.sendMessage(jidG, { text: '⚠️ El bot está desactivado en este grupo. Un admin puede usar *#on* para reactivarlo.' });
                return;
            }

            if (esGrupoG && getGrupo(jidG)?.soloAdmin && !esAdmin(groupMetadata, senderG) && !isOwner(senderG)) {
                await sock.sendMessage(jidG, { text: '⛔ Solo los administradores y owners pueden usar comandos en este grupo.' });
                return;
            }

            if (esGrupoG) {
                const gDataG = getGrupo(jidG);
                if (esMuteadoBot(gDataG, senderG) && !isOwner(senderG)) {
                    await sock.sendMessage(jidG, { text: '⛔ Estás silenciado en este grupo y no puedes usar comandos.' });
                    return;
                }
            }

            await manejarMensajePersonajes(sock, msg);
        } else {
            await manejarMensaje(sock, msg, groupMetadata);
        }
    } catch (err) {
        console.error('Error procesando mensaje:', err.message);
    }
}

// Solo los comandos pasan por la cola: los mensajes normales (conversación,
// AFK, respuestas de juegos, etc.) siguen procesándose sin esperar comandos.
async function procesarMensajeEntrante(sock, msg) {
    const { comando } = extraerComando(msg);
    if (!comando) return procesarMensajeEntranteInterno(sock, msg);
    return encolarComando(sock, msg, () => procesarMensajeEntranteInterno(sock, msg));
}

module.exports = { procesarMensajeEntrante, extraerComando };
