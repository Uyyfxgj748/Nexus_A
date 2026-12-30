const fs = require('fs');
const path = require('path');

const personajesPath = path.join(__dirname, 'src', 'personajes.json');
const usersPath = path.join(__dirname, 'data', 'users.json');
const backupPersonajes = path.join(__dirname, 'src', 'personajes.json.bak');
const backupUsers = path.join(__dirname, 'data', 'users.json.bak');

const COMPENSACION = 50000;

console.log('=== Unificación + resolución de conflictos ===\n');

// 1. Leer personajes
console.log('1. Leyendo personajes.json...');
const personajesData = JSON.parse(fs.readFileSync(personajesPath, 'utf8'));
const personajes = personajesData.personajes || [];
console.log('   Original:', personajes.length);

function nombreBase(p) {
    const n = p.nombre || '';
    return n.replace(/\s*\([^)]*\)\s*/g, '').trim().toLowerCase();
}

function serieRaiz(serie) {
    if (!serie) return '';
    let s = serie.toLowerCase().trim();
    s = s.replace(/\s*(season|temporada|movie|pelicula|ova|special|bonus stage|the movie).*$/i, '');
    s = s.replace(/\s*[0-9]+$/, '');
    s = s.replace(/\s*:\s*.*$/, '');
    s = s.replace(/\s*part\s*[0-9]+.*$/i, '');
    return s.trim();
}

// 2. Agrupar
const grupos = new Map();
for (const p of personajes) {
    const base = nombreBase(p);
    const raiz = serieRaiz(p.serie || '');
    const key = (base && base.length > 2 && raiz) ? base + '|' + raiz : 'unico|' + (p.id || Math.random());
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(p);
}

// Mapa variante -> principal
const mapaVarianteAPrincipal = new Map();
const limpiados = [];
let unificados = 0;
let eliminados = 0;

for (const [key, items] of grupos) {
    if (items.length === 1) {
        limpiados.push(items[0]);
        continue;
    }
    const sinParen = items.filter(i => !(i.nombre || '').includes('('));
    let principal;
    if (sinParen.length) {
        principal = sinParen.reduce((a, b) => (a.valor || 0) > (b.valor || 0) ? a : b);
    } else {
        principal = items.reduce((a, b) => (a.valor || 0) > (b.valor || 0) ? a : b);
    }
    limpiados.push(principal);
    unificados++;
    eliminados += items.length - 1;

    for (const item of items) {
        if (item.id && item.id !== principal.id) {
            mapaVarianteAPrincipal.set(item.id, principal);
        }
        if (item.nombre && item.nombre !== principal.nombre) {
            mapaVarianteAPrincipal.set(item.nombre.toLowerCase(), principal);
        }
    }
}

console.log('   Limpiados:', limpiados.length);
console.log('   Grupos unificados:', unificados);
console.log('   Variantes mapeadas:', mapaVarianteAPrincipal.size);

// 3. Backup personajes
fs.copyFileSync(personajesPath, backupPersonajes);
fs.writeFileSync(personajesPath, JSON.stringify({ personajes: limpiados }, null, 2));
console.log('\n2. personajes.json actualizado (backup creado).');

// 4. Procesar dueños con resolución de conflictos
console.log('\n3. Procesando dueños...');
if (!fs.existsSync(usersPath)) {
    console.log('   No existe data/users.json.');
    process.exit(0);
}

fs.copyFileSync(usersPath, backupUsers);
const users = JSON.parse(fs.readFileSync(usersPath, 'utf8'));

// Primero: recolectar todos los dueños de cada personaje principal por grupo
// Estructura: principalId -> { groupId -> [{ jid, entry, esVariante }] }
const dueñosPorPersonaje = new Map();

function getClavePrincipal(entry) {
    const id = typeof entry === 'object' ? entry.id : null;
    const nombre = typeof entry === 'string' ? entry : (entry.nombre || '');
    if (id && mapaVarianteAPrincipal.has(id)) {
        return mapaVarianteAPrincipal.get(id).id;
    }
    if (nombre && mapaVarianteAPrincipal.has(nombre.toLowerCase())) {
        return mapaVarianteAPrincipal.get(nombre.toLowerCase()).id;
    }
    return id || nombre.toLowerCase();
}

// Recolectar
for (const jid of Object.keys(users)) {
    const u = users[jid];
    if (!u) continue;

    // haremGrupo
    if (u.haremGrupo) {
        for (const groupId of Object.keys(u.haremGrupo)) {
            const harem = u.haremGrupo[groupId] || [];
            for (const entry of harem) {
                const clave = getClavePrincipal(entry);
                if (!dueñosPorPersonaje.has(clave)) dueñosPorPersonaje.set(clave, new Map());
                const porGrupo = dueñosPorPersonaje.get(clave);
                if (!porGrupo.has(groupId)) porGrupo.set(groupId, []);
                porGrupo.get(groupId).push({ jid, entry });
            }
        }
    }
}

// Resolver conflictos: primero se queda, otros reciben compensación
let transferencias = 0;
let compensaciones = 0;
const jidsACompensar = new Map(); // jid -> cantidad

for (const [clave, porGrupo] of dueñosPorPersonaje) {
    for (const [groupId, dueños] of porGrupo) {
        if (dueños.length <= 1) continue;
        // El primero se queda, los demás se compensan
        for (let i = 1; i < dueños.length; i++) {
            const perdedor = dueños[i];
            const actual = jidsACompensar.get(perdedor.jid) || 0;
            jidsACompensar.set(perdedor.jid, actual + COMPENSACION);
            compensaciones++;
        }
    }
}

// Aplicar: limpiar harems y transferir
for (const jid of Object.keys(users)) {
    const u = users[jid];
    if (!u) continue;

    // Compensación
    if (jidsACompensar.has(jid)) {
        u.monedas = (u.monedas || 0) + jidsACompensar.get(jid);
    }

    // Limpiar haremGrupo
    if (u.haremGrupo) {
        for (const groupId of Object.keys(u.haremGrupo)) {
            const harem = u.haremGrupo[groupId] || [];
            const nuevo = [];
            const vistos = new Set();
            for (const entry of harem) {
                const clave = getClavePrincipal(entry);
                if (vistos.has(clave)) continue;
                
                // Verificar si este jid es el ganador para este personaje en este grupo
                const porGrupo = dueñosPorPersonaje.get(clave);
                if (porGrupo && porGrupo.has(groupId)) {
                    const dueños = porGrupo.get(groupId);
                    if (dueños.length > 1 && dueños[0].jid !== jid) {
                        // Este jid no es el primero, no lo incluye
                        continue;
                    }
                }
                
                // Convertir a entrada principal si es variante
                const id = typeof entry === 'object' ? entry.id : null;
                const nombre = typeof entry === 'string' ? entry : (entry.nombre || '');
                let principal = null;
                if (id && mapaVarianteAPrincipal.has(id)) {
                    principal = mapaVarianteAPrincipal.get(id);
                } else if (nombre && mapaVarianteAPrincipal.has(nombre.toLowerCase())) {
                    principal = mapaVarianteAPrincipal.get(nombre.toLowerCase());
                }
                
                if (principal) {
                    nuevo.push({ id: principal.id, nombre: principal.nombre, valor: principal.valor });
                    transferencias++;
                } else {
                    nuevo.push(entry);
                }
                vistos.add(clave);
            }
            u.haremGrupo[groupId] = nuevo;
        }
    }

    // Limpiar harem global (similar)
    if (Array.isArray(u.harem)) {
        const nuevo = [];
        const vistos = new Set();
        for (const entry of u.harem) {
            const clave = getClavePrincipal(entry);
            if (vistos.has(clave)) continue;
            
            const id = typeof entry === 'object' ? entry.id : null;
            const nombre = typeof entry === 'string' ? entry : (entry.nombre || '');
            let principal = null;
            if (id && mapaVarianteAPrincipal.has(id)) {
                principal = mapaVarianteAPrincipal.get(id);
            } else if (nombre && mapaVarianteAPrincipal.has(nombre.toLowerCase())) {
                principal = mapaVarianteAPrincipal.get(nombre.toLowerCase());
            }
            
            if (principal) {
                nuevo.push({ id: principal.id, nombre: principal.nombre, valor: principal.valor });
                transferencias++;
            } else {
                nuevo.push(entry);
            }
            vistos.add(clave);
        }
        u.harem = nuevo;
    }
}

fs.writeFileSync(usersPath, JSON.stringify(users, null, 2));

console.log('   Transferencias:', transferencias);
console.log('   Compensaciones:', compensaciones, '(' + COMPENSACION + ' NC cada una)');
console.log('   Usuarios compensados:', jidsACompensar.size);
console.log('   users.json actualizado.');

console.log('\n=== Listo ===');
console.log('Reinicia el bot: pm2 restart nexus-bot');
console.log('Backups: src/personajes.json.bak, data/users.json.bak');
