const fs = require('fs');
const RUTA = 'src/personajes.json';
// Formato: Nombre:H|M|D:valor
const NUEVOS = {
 'Avatar: The Last Airbender': 'Aang:H:1500,Katara:M:1500,Sokka:H:1100,Toph Beifong:M:1600,Zuko:H:1800,Azula:M:1700,Iroh:H:1400,Ty Lee:M:900,Mai:M:900',
 'The Legend of Korra': 'Korra:M:1500,Asami Sato:M:1400,Mako:H:800,Bolin:H:900,Kuvira:M:900',
 'Phineas and Ferb': 'Phineas Flynn:H:1000,Ferb Fletcher:H:900,Candace Flynn:M:900,Perry the Platypus:H:1400,Doctor Doofenshmirtz:H:1300,Isabella Garcia-Shapiro:M:800,Vanessa Doofenshmirtz:M:800',
 'The Simpsons': 'Homer Simpson:H:1500,Marge Simpson:M:900,Bart Simpson:H:1300,Lisa Simpson:M:1000,Maggie Simpson:M:600,Ned Flanders:H:600,Mr. Burns:H:700',
 'Futurama': 'Philip J. Fry:H:1100,Turanga Leela:M:1200,Bender Rodriguez:H:1500,Amy Wong:M:800,Doctor Zoidberg:H:900',
 'Star vs. the Forces of Evil': 'Star Butterfly:M:1500,Marco Diaz:H:1100,Eclipsa Butterfly:M:900,Janna Ordonia:M:700,Tom Lucitor:H:700',
 'Miraculous Ladybug': 'Marinette Dupain-Cheng:M:1400,Adrien Agreste:H:1300,Alya Cesaire:M:700,Chloe Bourgeois:M:800,Kagami Tsurugi:M:700',
 'Teen Titans': 'Robin:H:1200,Starfire:M:1600,Raven:M:1800,Beast Boy:H:1000,Cyborg:H:900,Terra:M:700',
 'Castlevania': 'Trevor Belmont:H:1100,Sypha Belnades:M:1100,Alucard:H:1700,Carmilla:M:1000,Lenore:M:800',
 'Over the Garden Wall': 'Wirt:H:900,Gregory:H:700,Beatrice:M:800,The Beast:D:600',
 'BoJack Horseman': 'BoJack Horseman:H:1300,Princess Carolyn:M:800,Diane Nguyen:M:800,Todd Chavez:H:900,Mr. Peanutbutter:H:900',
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
    fs.copyFileSync(RUTA, RUTA + '.antes_lote2');
    fs.writeFileSync(RUTA, JSON.stringify(data, null, 2));
}
console.log(`Agregados: ${total} | Total: ${data.personajes.length}`);
