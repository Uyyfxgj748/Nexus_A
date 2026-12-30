const fs = require('fs');
function cambiar(archivo, buscar, poner) {
    const s = fs.readFileSync(archivo, 'utf8');
    if (!s.includes(buscar)) throw new Error('No encontré el texto en ' + archivo);
    fs.writeFileSync(archivo, s.replace(buscar, () => poner));
}
if (fs.readFileSync('src/messageRouter.js', 'utf8').includes('PARES_LID')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
fs.copyFileSync('data/users.json', 'data/users.json.antes_lid');

const router = 'src/messageRouter.js';
cambiar(router,
    "const { registrarParticipantes, resolverJid, migrarCuentasLid, getLidMap } = require('./lidResolver');",
    "const { registrarContacto, registrarParticipantes, resolverJid, getLidMap } = require('./lidResolver');\nconst { migrarCuentasLid } = require('./database');");
cambiar(router, 'let groupMetadata = null;', `// PARES_LID: cada mensaje trae el @lid y el número; se guardan y se fusionan
        let parNuevo = false;
        for (const [a, b] of [[msg.key.participant, msg.key.participantAlt], [msg.key.remoteJid, msg.key.remoteJidAlt]]) {
            if (a && b) {
                const lid = a.endsWith('@lid') ? a : b;
                if (registrarContacto({ id: lid === a ? b : a, lid })) parNuevo = true;
            }
        }
        if (parNuevo) migrarCuentasLid(getLidMap());

        let groupMetadata = null;`);

cambiar('src/database.js', 'phoneData.advertencias = Math.max', `for (const [k, v] of Object.entries(lidData)) {
                if (phoneData[k] === undefined || phoneData[k] === null) phoneData[k] = v;
            }
            for (const [g, lista] of Object.entries(lidData.haremGrupo || {})) {
                const actual = phoneData.haremGrupo[g] || [];
                const ya = new Set(actual.map(p => JSON.stringify(p)));
                phoneData.haremGrupo[g] = actual.concat(lista.filter(p => ya.has(JSON.stringify(p)) === false));
            }

            phoneData.advertencias = Math.max`);
console.log('Listo');
