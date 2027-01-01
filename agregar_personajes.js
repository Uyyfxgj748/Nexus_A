const fs = require('fs');
const RUTA = 'src/personajes.json';
// Formato: Nombre:H|M|D:valor
const NUEVOS = {
 'Smiling Friends': 'Pim Pimling:H:1500,Charlie Dompler:H:1500,Allan Red:H:900,Glep:H:1200,Mr. Boss:H:1000,Mr. Frog:H:1100,Smormu:M:400',
 'Rick and Morty': 'Rick Sanchez:H:2000,Morty Smith:H:1600,Summer Smith:M:1100,Beth Smith:M:900,Jerry Smith:H:600,Mr. Meeseeks:H:1000,Birdperson:H:800,Evil Morty:H:1400,Squanchy:H:500,Mr. Poopybutthole:H:600,Unity:D:700',
 'Gravity Falls': 'Dipper Pines:H:1400,Mabel Pines:M:1500,Stanley Pines:H:1200,Stanford Pines:H:1200,Bill Cipher:H:2000,Wendy Corduroy:M:1000,Soos Ramirez:H:800,Pacifica Northwest:M:900',
 'Hazbin Hotel': 'Charlie Morningstar:M:1600,Vaggie:M:1100,Alastor:H:2000,Angel Dust:H:1700,Husk:H:900,Niffty:M:900,Lucifer Morningstar:H:1500,Vox:H:1200,Valentino:H:700,Velvette:M:800,Sir Pentious:H:900',
 'Helluva Boss': 'Blitzo:H:1500,Moxxie:H:1100,Millie:M:1100,Loona:M:1400,Stolas:H:1400,Octavia:M:800,Fizzarolli:H:900,Verosika Mayday:M:700',
 'The Amazing Digital Circus': 'Pomni:M:1700,Jax:H:1600,Ragatha:M:1200,Caine:H:1200,Gangle:M:900,Zooble:D:900,Kinger:H:900,Bubble:D:400',
 'The Owl House': 'Luz Noceda:M:1400,Amity Blight:M:1500,Eda Clawthorne:M:1200,King Clawthorne:H:900,Hunter:H:1100,Willow Park:M:900,Gus Porter:H:600,Lilith Clawthorne:M:700',
 'Steven Universe': 'Steven Universe:H:1300,Garnet:M:1300,Amethyst:M:1000,Pearl:M:1100,Connie Maheswaran:M:800,Peridot:M:1200,Lapis Lazuli:M:1300,Rose Quartz:M:900',
 'Murder Drones': 'Uzi Doorman:M:1500,Serial Designation N:H:1400,Serial Designation V:M:1200,Serial Designation J:M:900,Cyn:M:1100',
 'South Park': 'Eric Cartman:H:1500,Stan Marsh:H:900,Kyle Broflovski:H:900,Kenny McCormick:H:1300,Butters Stotch:H:1200,Randy Marsh:H:800,Wendy Testaburger:M:600',
};
const GENERO = { H: 'Hombre', M: 'Mujer', D: 'Desconocido' };
const limpiar = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const clave = (n, s) => limpiar(n).split('_').sort().join(' ') + '|' + limpiar(s);

const data = JSON.parse(fs.readFileSync(RUTA, 'utf8'));
const ya = new Set(data.personajes.map(p => clave(p.nombre, p.serie)));
const ids = new Set(data.personajes.map(p => p.id));
let total = 0;
for (const [serie, texto] of Object.entries(NUEVOS)) {
    for (const item of texto.split(',')) {
        const [nombre, g, valor] = item.split(':');
        const id = `${limpiar(nombre)}_${limpiar(serie)}`;
        if (ya.has(clave(nombre, serie)) || ids.has(id)) continue;
        data.personajes.push({ nombre, genero: GENERO[g], serie, valor: Number(valor), tag: limpiar(nombre), id });
        total++;
    }
}
if (total) {
    fs.copyFileSync(RUTA, RUTA + '.antes_nuevos');
    fs.writeFileSync(RUTA, JSON.stringify(data, null, 2));
}
console.log(`Agregados: ${total} | Total: ${data.personajes.length}`);
