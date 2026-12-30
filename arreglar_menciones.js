const fs = require('fs');
const f = 'src/messageRouter.js';
let s = fs.readFileSync(f, 'utf8');
const marca = 'if (parNuevo) migrarCuentasLid(getLidMap());';
if (s.includes('MENCIONES_LID')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
if (s.includes(marca) === false) throw new Error('Primero corre arreglar_lid.js');
const nuevo = `// MENCIONES_LID: pedirle a Baileys el número de los etiquetados o citados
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
        `;
fs.writeFileSync(f, s.replace(marca, () => nuevo + marca));
console.log('Listo');
