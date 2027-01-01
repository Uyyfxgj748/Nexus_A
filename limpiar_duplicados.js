// node limpiar_duplicados.js          -> solo revisa y genera el informe
// node limpiar_duplicados.js aplicar  -> borra los duplicados seguros (con respaldo)
const fs = require('fs');
const RUTA = 'src/personajes.json';
const data = JSON.parse(fs.readFileSync(RUTA, 'utf8'));
const lista = data.personajes;

const limpiar = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const nombreClave = p => limpiar(p.nombre).split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
// La misma serie escrita distinto. Puedes agregar más líneas.
const ALIAS = [
    ['misskobayashidragonmaid', 'misskobayashisdragonmaid', 'kobayashisanchinomaiddragon', 'kobayashisanchinomaidragon'],
    ['sololeveling', 'oredakelevelupnaken'],
];
const serieClave = p => {
    const s = limpiar(p.serie).replace(/[^a-z0-9]/g, '');
    return ALIAS.find(g => g.includes(s))?.[0] || s;
};

// Nombres que alguien ya tiene en su harem
const enHarem = new Set();
for (const u of Object.values(JSON.parse(fs.readFileSync('data/users.json', 'utf8')))) {
    for (const h of [...Object.values(u.haremGrupo || {}).flat(), ...(u.harem || [])]) {
        enHarem.add(limpiar(typeof h === 'string' ? h : h?.nombre));
    }
}
const puntos = p => (enHarem.has(limpiar(p.nombre)) ? 1e7 : 0) + (p.tag ? 1e6 : 0) + Number(p.valor || 0);

const grupos = new Map();
for (const p of lista) {
    const k = nombreClave(p) + '|' + serieClave(p);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(p);
}
const borrar = new Set();
const informe = ['== SEGUROS (mismo nombre y misma serie) =='];
for (const g of grupos.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => puntos(b) - puntos(a));
    g.slice(1).forEach(p => borrar.add(p));
    informe.push(`Se queda: ${g[0].nombre} [${g[0].serie}]  |  Se borra: ${g.slice(1).map(p => `${p.nombre} [${p.serie}]`).join(', ')}`);
}

const porNombre = new Map();
for (const p of lista.filter(x => !borrar.has(x))) {
    const k = nombreClave(p);
    if (!porNombre.has(k)) porNombre.set(k, []);
    porNombre.get(k).push(p);
}
const dudosos = [...porNombre.values()].filter(g => g.length > 1);
informe.push('', '== DUDOSOS (mismo nombre, otra serie; NO se borran) ==');
dudosos.forEach(g => informe.push(g.map(p => `${p.nombre} [${p.serie}]`).join('  /  ')));

fs.writeFileSync('informe_duplicados.txt', informe.join('\n'));
console.log(`Total: ${lista.length} | Seguros para borrar: ${borrar.size} | Dudosos: ${dudosos.length}`);

if (process.argv[2] === 'aplicar') {
    fs.copyFileSync(RUTA, RUTA + '.antes_duplicados');
    data.personajes = lista.filter(p => !borrar.has(p));
    fs.writeFileSync(RUTA, JSON.stringify(data, null, 2));
    console.log('Borrados. Respaldo en ' + RUTA + '.antes_duplicados');
}
