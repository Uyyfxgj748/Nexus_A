const fs = require('fs');
const path = require('path');

const personajesPath = path.join(__dirname, 'src', 'personajes.json');
const backupPath = path.join(__dirname, 'src', 'personajes.json.bak_nuevos');

const SERIE = 'Seitokai ni mo Ana wa Aru!';

const nuevos = [
    { nombre: 'Hisako Kotobuki', genero: 'Mujer', valor: 850, tag: 'kotobuki_hisako' },
    { nombre: 'Komaro Michinoku', genero: 'Mujer', valor: 900, tag: 'michinoku_komaro' },
    { nombre: 'Arisu Terui', genero: 'Mujer', valor: 880, tag: 'terui_arisu' },
    { nombre: 'Tan Otori', genero: 'Hombre', valor: 720, tag: 'otori_tan' },
    { nombre: 'Ume Mizunoe', genero: 'Hombre', valor: 650, tag: 'mizunoe_ume' },
    { nombre: 'Satomi Hiratsuka', genero: 'Mujer', valor: 600, tag: 'hiratsuka_satomi' },
    { nombre: 'Mayuki Kotobuki', genero: 'Mujer', valor: 450, tag: 'kotobuki_mayuki' },
    { nombre: 'Youka Houjou', genero: 'Mujer', valor: 400, tag: 'houjou_youka' },
    { nombre: 'Chloe Honma', genero: 'Mujer', valor: 380, tag: 'honma_chloe' },
    { nombre: 'Wani Janome', genero: 'Mujer', valor: 350, tag: 'janome_wani' },
    { nombre: 'Inaho Kozuka', genero: 'Mujer', valor: 320, tag: 'kozuka_inaho' },
    { nombre: 'Yoshino Saegusa', genero: 'Mujer', valor: 300, tag: 'saegusa_yoshino' },
    { nombre: 'Tatsuko Aoki', genero: 'Mujer', valor: 280, tag: 'aoki_tatsuko' },
    { nombre: 'Taiga Kotobuki', genero: 'Hombre', valor: 250, tag: 'kotobuki_taiga' },
];

function slug(s) {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

console.log('Leyendo personajes.json...');
const data = JSON.parse(fs.readFileSync(personajesPath, 'utf8'));
const personajes = data.personajes || [];
console.log('Actuales:', personajes.length);

const existentes = new Set(personajes.map(p => (p.nombre || '').toLowerCase()));
const idsExistentes = new Set(personajes.map(p => p.id));

let agregados = 0;
for (const n of nuevos) {
    const id = slug(n.nombre + '_' + SERIE);
    if (existentes.has(n.nombre.toLowerCase()) || idsExistentes.has(id)) {
        console.log('Ya existe:', n.nombre);
        continue;
    }
    personajes.push({
        nombre: n.nombre,
        genero: n.genero,
        serie: SERIE,
        valor: n.valor,
        tag: n.tag,
        id: id
    });
    agregados++;
    console.log('Agregado:', n.nombre);
}

fs.copyFileSync(personajesPath, backupPath);
console.log('\\nBackup creado: src/personajes.json.bak_nuevos');

fs.writeFileSync(personajesPath, JSON.stringify({ personajes }, null, 2));
console.log('personajes.json actualizado.');
console.log('Agregados:', agregados);
console.log('Total ahora:', personajes.length);
console.log('\\nReinicia el bot: pm2 restart nexus-bot');
