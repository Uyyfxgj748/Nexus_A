#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
//  Diagnóstico de Pixiv: ¿el token sirve y la cuenta devuelve obras R-18?
//  Uso:  node scripts/pixiv_diagnostico.js [consulta]      (ej: node scripts/pixiv_diagnostico.js milf)
//  Solo muestra CONTEOS, no títulos ni imágenes.
// ─────────────────────────────────────────────────────────────
const path = require('path');
try { require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true }); } catch {}

const { obtenerCliente, _internos } = require('../src/pixiv');

(async () => {
    const consulta = process.argv.slice(2).join(' ').trim() || 'milf';

    if (!process.env.PIXIV_REFRESH_TOKEN) {
        console.log('❌ No hay PIXIV_REFRESH_TOKEN en el .env');
        process.exit(1);
    }
    if (_internos.esConsultaMenorPixiv(consulta)) {
        console.log('⛔ Esa consulta no se prueba (el bot no busca contenido +18 de personajes con apariencia de menores).');
        process.exit(1);
    }

    const cliente = await obtenerCliente();
    if (!cliente) {
        console.log('❌ No pude autenticar: el token está mal copiado, vencido o revocado.');
        process.exit(1);
    }
    console.log('✅ Autenticación con Pixiv OK\n');

    async function probar(etiqueta, q) {
        try {
            const pagina = await cliente.searchIllust(q, {
                search_target: 'partial_match_for_tags',
                sort: 'date_desc',
                include_translated_tag_results: true,
                search_ai_type: 1,
            });
            const items = pagina.illusts || [];
            const por = n => items.filter(i => Number(i.x_restrict) === n).length;
            const buenos = _internos.filtrarYOrdenarPixiv(items, consulta, { adulto: true }).length;
            console.log(`${etiqueta} "${q}": ${items.length} obras → generales: ${por(0)} · R-18: ${por(1)} · R-18G: ${por(2)} · aptas para #nsfw: ${buenos}`);
            return { total: items.length, r18: por(1) };
        } catch (e) {
            console.log(`${etiqueta} "${q}": error → ${e.message}`);
            return { total: 0, r18: 0, error: true };
        }
    }

    const a = await probar('Sin tag R-18 ', consulta);
    const b = await probar('Con tag R-18  ', `${consulta} R-18`);

    console.log('');
    if (a.error && b.error) console.log('⚠️  Las dos búsquedas fallaron: revisa conexión/token (mira el error de arriba).');
    else if (a.total + b.total === 0) console.log('⚠️  Pixiv no devolvió nada: prueba con otra palabra.');
    else if (b.r18 === 0 && a.r18 === 0) console.log('⚠️  Pixiv NO está devolviendo obras R-18. Casi seguro tu cuenta las tiene ocultas: en pixiv.net (versión web) → Configuración → ajustes de visualización → activa mostrar R-18. La cuenta debe tener fecha de nacimiento de mayor de edad.');
    else if (b.r18 > a.r18) console.log('✅ Tu cuenta sí ve R-18 y buscar con el tag "R-18" trae más obras adultas (justo lo que hace el bot ahora).');
    else console.log('✅ Tu cuenta sí ve R-18.');
    process.exit(0);
})().catch(e => { console.error('Error:', e.message); process.exit(1); });
