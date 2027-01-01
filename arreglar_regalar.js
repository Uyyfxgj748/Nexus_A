const fs = require('fs');
const f = 'src/personajes.js';
const s = fs.readFileSync(f, 'utf8');
if (s.includes('REGALAR_TODO')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
const a = s.indexOf("case 'givechar':");
const b = s.indexOf("case 'giveallharem': {", a);
const c = s.indexOf("case 'sell':", b);
if (a < 0 || b < 0 || c < 0) throw new Error('No encontré los comandos de regalar');
const uno = s.slice(a, b);
const fin = s.slice(0, c).lastIndexOf('\n        //');
const llave = uno.indexOf("case 'regalar': {") + "case 'regalar': {".length;

// REGALAR_TODO: "#regalar all @usuario" y "#giveallharem @usuario" hacen lo mismo
const nuevo = `case 'givechar':
        case 'givewaifu':
        case 'regalar':
        case 'giveallharem': {
            // REGALAR_TODO
            const palabras = args.map(x => x.toLowerCase());
            const todo = palabras.includes('all') || palabras.includes('todo') ||
                String(msg.message.extendedTextMessage?.text || '').toLowerCase().startsWith('#giveallharem');
            if (todo) {
                const destino = (msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [])
                    .map(j => resolverJid(j.replace(/:\\d+@/, '@')))
                    .filter(j => j && j.endsWith('@g.us') === false)[0];
                if (!destino) return sock.sendMessage(jid, { text: \`\${ERR} Uso: #regalar all @usuario\` }, Q);
                if (destino === senderJid) return sock.sendMessage(jid, { text: \`\${ERR} No puedes regalarte tu propio harem.\` }, Q);
                const mios = [...getHaremGrupo(u, groupId), ...(u.harem || [])];
                if (!mios.length) return sock.sendMessage(jid, { text: \`\${ERR} Tu harem está vacío.\` }, Q);
                if (palabras.includes('confirmar') === false) {
                    return sock.sendMessage(jid, { text: \`\${INFO} Vas a regalar *\${mios.length}* personajes y no se puede deshacer.\\nEscribe: *#regalar all @usuario confirmar*\` }, Q);
                }
                const otro = asegurarUsuario(usuarios, destino);
                const suyos = getHaremGrupo(otro, groupId);
                const repetidos = [];
                let dados = 0;
                for (const p of mios) {
                    if (estaEnHarem(suyos, obtenerNombrePersonajeValor(p))) repetidos.push(p);
                    else { suyos.push(p); dados++; }
                }
                u.haremGrupo[groupId] = repetidos;
                u.harem = [];
                usuarios[senderJid] = u;
                usuarios[destino] = otro;
                guardarUsuarios(usuarios);
                const aviso = repetidos.length ? \`\\n\${repetidos.length} se quedaron contigo porque ya los tenía.\` : '';
                await sock.sendMessage(jid, { text: \`\${OK} \\\`\${pushName}\\\` regaló \${dados} personajes a \\\`\${destino.split('@')[0]}\\\`\${aviso}\` }, Q);
                break;
            }
` + uno.slice(llave).replace(/^\n/, '').replace(/\n\s*\/\/[^\n]*REGALAR TODO[^\n]*\n\s*$/, '\n');

fs.copyFileSync(f, f + '.antes_regalar');
fs.writeFileSync(f, s.slice(0, a) + nuevo + s.slice(fin));
console.log('Listo');
