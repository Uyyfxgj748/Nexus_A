const fs = require('fs');
const f = 'src/extras.js';
const s = fs.readFileSync(f, 'utf8');
if (s.includes('evento_tirada.json')) {
    console.log('Ya estaba aplicado');
    process.exit(0);
}
const a = s.indexOf('function iniciarSchedulerEventos(');
const fin = '}, 20 * 60 * 1000);\n}';
const b = s.indexOf(fin, a);
if (a < 0 || b < 0) throw new Error('No encontré el programador');
const nuevo = `function iniciarSchedulerEventos(sock, obtenerGrupos) {
    if (_schedulerInterval) clearInterval(_schedulerInterval);
    const archivo = path.join(__dirname, '../data/evento_tirada.json');
    // La hora de la próxima tirada se guarda en disco: reconectar no la reinicia
    _schedulerInterval = setInterval(async () => {
        let proxima = 0;
        try { proxima = fs.readJsonSync(archivo).proxima; } catch {}
        if (!proxima) {
            fs.writeJsonSync(archivo, { proxima: Date.now() + 20 * 60 * 1000 });
            return;
        }
        if (Date.now() < proxima) return;
        fs.writeJsonSync(archivo, { proxima: Date.now() + 2 * 60 * 60 * 1000 });
        const sale = Math.random() < 0.50;
        const activos = Object.values(obtenerGrupos()).filter(g => g.eventosHabilitados === true && g.botActivo !== false).length;
        console.log('[Evento] tirada:', sale ? 'sale' : 'no sale', '| grupos activos:', activos, '| interruptor:', botState.eventosActivos, '| hay otro:', Boolean(obtenerEventoActivo()));
        if (sale) await _dispararEvento(sock, obtenerGrupos);
    }, 60 * 1000);
}`;
fs.writeFileSync(f, s.slice(0, a) + nuevo + s.slice(b + fin.length));
console.log('Listo');
