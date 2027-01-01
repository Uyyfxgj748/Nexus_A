// Texto de #pin con el mismo estilo de #mychar y #jefe
const { tarjeta } = require('./imagenes_juego');

const limpio = (t, max = 250) => {
    const x = String(t || '').replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();
    return x.length > max ? x.slice(0, max).trim() + '…' : x;
};

function fecha(valor) {
    const d = new Date(valor || NaN);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });
}

function captionPin(info = {}, busqueda) {
    const lineas = [];
    const poner = (simbolo, nombre, valor) => { if (valor || valor === 0) lineas.push(`${simbolo} ${nombre}: *${valor}*`); };
    const titulo = limpio(info.titulo, 150);
    const descripcion = limpio(info.descripcion);
    const seg = Math.round(info.duracion > 1000 ? info.duracion / 1000 : info.duracion || 0);

    poner('⌕', 'Búsqueda', limpio(busqueda, 100));
    poner('✧', 'Título', titulo);
    poner('𓂃', 'Descripción', descripcion === titulo ? '' : descripcion);
    poner('❀', 'Autor', limpio(info.autor || info.username, 60));
    poner('♡', 'Me gusta', info.likes);
    poner('☾', 'Publicado', fecha(info.fecha || info.createdAt));
    poner('⊹', 'Tipo', info.tipo === 'video' ? 'Video' : info.tipo ? 'Imagen' : '');
    poner('⋆', 'Duración', seg > 0 ? (seg >= 60 ? `${Math.floor(seg / 60)}m ${seg % 60}s` : `${seg}s`) : '');

    return tarjeta('Pinterest', lineas.length ? lineas : ['✧ Sin información']);
}

module.exports = { captionPin };
