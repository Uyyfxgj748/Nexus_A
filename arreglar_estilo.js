const fs = require('fs');
const archivos = {};
for (const n of ['economy', 'combate', 'casino']) archivos[n] = fs.readFileSync(`src/${n}.js`, 'utf8');
if (archivos.casino.includes('ESTILO_NEXUS')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
// Cambia desde "inicio" hasta el final de "fin"
function tramo(n, inicio, fin, nuevo) {
    const s = archivos[n];
    const a = s.indexOf(inicio);
    const b = s.indexOf(fin, a);
    if (a < 0 || b < 0) throw new Error('No encontré en ' + n + ': ' + inicio);
    archivos[n] = s.slice(0, a) + nuevo + s.slice(b + fin.length);
}

// DAILY (aviso de espera)
tramo('economy', 'text: `${WARN} Ya recogiste tu diario.', '*${u.dailyStreak || 1}* día(s)`',
    "text: require('./imagenes_juego').tarjeta('Daily', ['☾ Ya recogiste tu diario', `⌕ Vuelve en *${horas}h ${minutos}m*`, `♡ Racha: *${u.dailyStreak || 1}* día(s)`])");
// DAILY (premio)
tramo('economy', "text: `${H('Recompensa Diaria')}", '*${u.monedas.toLocaleString()} ⓃNC*`',
    `text: require('./imagenes_juego').tarjeta('Recompensa diaria', [
            \`⟡ Base: *+\${base.toLocaleString()} ⓃNC*\`,
            ...(streak > 1 ? [\`✧ Bonus racha: *+\${bonus.toLocaleString()} ⓃNC*\`] : []),
            \`❀ Total: *+\${ganadas.toLocaleString()} ⓃNC*\`,
            ...eventoMsg.split('\\n').filter(Boolean).map(l => '⊹ ' + l.replace('| ', '')),
            streak > 1 ? \`♡ Racha: día *\${streak}*\` : '♡ Racha iniciada',
            \`☾ Saldo: *\${u.monedas.toLocaleString()} ⓃNC*\`,
        ])`);

// PVP
tramo('combate', 'const resultado =\n`「✦」 *Combate PVP*', '${ERR} ${perdedor} pierde`;',
    `const resultado = require('./imagenes_juego').tarjeta('Combate PVP', [
        \`⟡ \${nA}: *\${Math.round(poderA)}* poder\${criticoA}\`,
        \`☾ \${nD}: *\${Math.round(poderD)}* poder\${criticoD}\`,
        ...itemsMsgs.split('\\n').filter(Boolean).map(l => '⊹ ' + l),
        '─────────',
        \`♡ Gana: *\${ganador}*\`,
        \`✧ Premio: *+\${recompensa.toLocaleString()} ⓃNC*\`,
        \`⋆ Experiencia: *+\${xp} XP*\`,
        \`❦ Pierde: \${perdedor}\`,
    ]);`);

// SLOTS: decoración nueva y resultados con emojis (7 símbolos, mismas probabilidades)
tramo('casino', 'const SIMBOLOS = [', '];', "const SIMBOLOS = ['♠️', '♥️', '♣️', '🔔', '⭐', '💎', '7️⃣']; // ESTILO_NEXUS");
tramo('casino', 'function _buildFrame(a, b, c, footer) {', '\n}\n', `function _buildFrame(a, b, c, footer) {
    const pie = footer.split('\\n').filter(l => l.trim()).map(l => '┊ ' + l).join('\\n');
    return \`꒰ঌ 𝐒𝐋𝐎𝐓𝐒 ໒꒱\\n୨୧ ─────── ୨୧\\n┊  \${a}  ┊  \${b}  ┊  \${c}  ┊\\n୨୧ ─────── ୨୧\\n\${pie}\`;
}
`);
let c = archivos.casino;
c = c.split("s1 === '7'").join("s1 === '7️⃣'").split("s1 !== '7'").join("s1 !== '7️⃣'");
c = c.split("s1 === '◈'").join("s1 === '💎'").split("s1 === '☆'").join("s1 === '⭐'");
c = c.split('TRIPLE ◈').join('TRIPLE 💎').split('TRIPLE ☆').join('TRIPLE ⭐');
c = c.split("_buildFrame('◇', '◇', '◇'").join("_buildFrame('❔', '❔', '❔'");
archivos.casino = c;

for (const [n, s] of Object.entries(archivos)) {
    fs.copyFileSync(`src/${n}.js`, `src/${n}.js.antes_estilo`);
    fs.writeFileSync(`src/${n}.js`, s);
}
console.log('Listo');
