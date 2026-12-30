const fs = require('fs');
const [lid, numero] = process.argv.slice(2);
const mapa = JSON.parse(fs.readFileSync('data/lid_map.json', 'utf8'));
fs.copyFileSync('data/users.json', 'data/users.json.antes_vincular');
mapa[lid + '@lid'] = numero + '@s.whatsapp.net';
fs.writeFileSync('data/lid_map.json', JSON.stringify(mapa, null, 2));
console.log('Vinculado');
