#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
//  generar_catalogo.js — crea la página web del catálogo de comandos
//
//  Uso:   node scripts/generar_catalogo.js https://usuario.github.io/nexus-web/
//         (o con CATALOGO_URL en el .env, sin pasar argumento)
//
//  Lee los comandos directamente de #menu (construirMenu), así que cada vez que
//  agregues o cambies comandos solo vuelves a correr esto y a publicar.
//  Genera la carpeta web/ lista para subir a GitHub Pages / Netlify / etc.:
//     web/index.html       → catálogo con buscador y etiquetas og: para la tarjeta
//     web/menu-banner.jpg  → imagen de la tarjeta (la imagen de tu #menu)
//
//  Los comandos +18 NO se publican en la página.
// ─────────────────────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const SALIDA = path.join(RAIZ, 'web');

try { require('dotenv').config({ path: path.join(RAIZ, '.env') }); } catch {}

// ── URL base ────────────────────────────────────────────────────────────────
function normalizarUrl(u) {
    let url = (u || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (!url.endsWith('/')) url += '/';
    return url;
}

// ── Utilidades de texto ─────────────────────────────────────────────────────
const esc = s => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cat';

// *negrita* → <b>, _cursiva_ → <i>, `código` → <code> (formato de WhatsApp), ya escapado
function formatoWA(texto) {
    return esc(texto)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1<b>$2</b>')
        .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,:;!?]|$)/g, '$1<i>$2</i>');
}

// Comandos +18: no van en una página pública
const ES_NSFW = /nsfw|menu18|\+18|18\+|hentai|hitomi|porn|xnxx|xvideo/i;

// ── Parser del texto de #menu ───────────────────────────────────────────────
// Formato (ver construirMenu):
//   ◈ *TITULO*            ← inicia sección
//   Descripción de la sección
//   `#cmd` `#alias` _<args>_   ← comando(s)
//   > Descripción del comando
//   ╰──...╯              ← divisor: termina la sección
function parsearMenu(texto) {
    const canal = (texto.match(/https:\/\/whatsapp\.com\/channel\/[A-Za-z0-9]+/) || [''])[0];
    const dev = (texto.match(/ᴅᴇᴠᴇʟᴏᴘᴇʀ\s*::\*?\s*(\S+)/) || [])[1] || '';

    const secciones = [];
    let sec = null;
    let entrada = null;

    for (const cruda of texto.split('\n')) {
        const l = cruda.trim();

        const h = l.match(/^◈\s*\*(.+?)\*/);
        if (h) {
            sec = { titulo: h[1].trim(), intro: '', entradas: [] };
            secciones.push(sec);
            entrada = null;
            continue;
        }
        if (!sec) continue;
        if (l.startsWith('╰')) { sec = null; entrada = null; continue; }   // divisor
        if (!l) continue;

        if (l.startsWith('`#')) {
            const sinCodigo = l.replace(/`[^`]*`/g, ' ');
            entrada = {
                cmds: [...l.matchAll(/`(#[^`]+)`/g)].map(m => m[1]),
                args: [...sinCodigo.matchAll(/_([^_]+)_/g)].map(m => m[1]),
                desc: ''
            };
            sec.entradas.push(entrada);
            continue;
        }
        if (l.startsWith('>')) {
            if (entrada) entrada.desc += (entrada.desc ? ' ' : '') + l.replace(/^>\s*/, '');
            continue;
        }
        if (!sec.intro && !sec.entradas.length) {         // primera línea: introducción de la sección
            sec.intro = l;
        } else {                                          // nota / subtítulo dentro de la sección
            const ultima = sec.entradas[sec.entradas.length - 1];
            if (ultima && ultima.nota !== undefined) ultima.nota += '\n' + l;   // subtítulo + su descripción
            else sec.entradas.push({ nota: l });
            entrada = null;
        }
    }

    // Quitar +18 y secciones que queden vacías
    for (const s of secciones) {
        s.entradas = s.entradas.filter(e =>
            e.nota ? !ES_NSFW.test(e.nota) : !ES_NSFW.test(e.cmds.join(' ') + ' ' + e.args.join(' ') + ' ' + e.desc)
        );
    }
    return { canal, dev, secciones: secciones.filter(s => s.entradas.some(e => e.cmds)) };
}

// ── Tamaño de imagen (para og:image:width/height) ───────────────────────────
function tamanoImagen(buf) {
    try {
        if (buf[0] === 0x89 && buf[1] === 0x50) {                         // PNG
            return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
        }
        if (buf[0] === 0xff && buf[1] === 0xd8) {                         // JPEG
            let i = 2;
            while (i < buf.length) {
                if (buf[i] !== 0xff) { i++; continue; }
                const marca = buf[i + 1];
                const largo = buf.readUInt16BE(i + 2);
                if (marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca)) {
                    return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
                }
                i += 2 + largo;
            }
        }
    } catch {}
    return null;
}

// ── HTML ────────────────────────────────────────────────────────────────────
const CSS = `
:root{color-scheme:dark;--bg:#080c11;--panel:#0f151d;--panel2:#131b25;--line:#1d2a38;--txt:#d5e1ec;--dim:#7b8da0;--acc:#39ff88;--acc2:#4cc9ff;--warn:#ffd166}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,"Roboto Mono","Liberation Mono",monospace;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
.wrap{max-width:780px;margin:0 auto;padding:0 14px 60px}
header.hero{padding:18px 0 10px}
.banner{width:100%;height:150px;object-fit:cover;object-position:center 30%;border-radius:12px;border:1px solid var(--line);display:block;margin-bottom:14px;background:var(--panel)}
.prompt{color:var(--dim);font-size:12px}
.prompt b{color:var(--acc);font-weight:600}
h1{margin:4px 0 2px;font-size:22px;letter-spacing:.5px}
h1 .cur{display:inline-block;width:9px;height:19px;background:var(--acc);margin-left:5px;vertical-align:-3px;animation:b 1s steps(2,start) infinite}
@keyframes b{to{visibility:hidden}}
.sub{color:var(--dim);margin:0 0 12px}
.btn{display:inline-block;border:1px solid var(--acc);color:var(--acc);text-decoration:none;padding:6px 12px;border-radius:8px;font-size:13px;margin:0 8px 6px 0}
.btn:active{background:rgba(57,255,136,.12)}
.bar{position:sticky;top:0;z-index:5;background:var(--bg);padding:10px 0 8px;margin-top:6px;border-bottom:1px solid var(--line)}
.search{display:flex;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:0 12px}
.search:focus-within{border-color:var(--acc)}
.search span{color:var(--acc)}
.search input{flex:1;min-width:0;background:none;border:0;outline:0;color:var(--txt);font:inherit;padding:12px 0}
.search small{color:var(--dim);white-space:nowrap}
.chips{display:flex;gap:6px;overflow-x:auto;padding:9px 0 2px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chips a{flex:none;color:var(--dim);text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px;background:var(--panel)}
.chips a:active{color:var(--acc);border-color:var(--acc)}
details.cat{background:var(--panel);border:1px solid var(--line);border-radius:12px;margin:10px 0;scroll-margin-top:110px}
details.cat[open]{border-color:#27384a}
details.cat>summary{list-style:none;cursor:pointer;padding:13px 14px;display:flex;align-items:center;gap:8px}
details.cat>summary::-webkit-details-marker{display:none}
details.cat>summary::before{content:"▸";color:var(--acc);transition:transform .15s}
details.cat[open]>summary::before{transform:rotate(90deg)}
.ct{font-weight:700;letter-spacing:.3px}
.cn{margin-left:auto;color:var(--dim);font-size:12px}
.intro{color:var(--dim);margin:0;padding:0 14px 8px;font-size:13px}
.list{padding:2px 8px 10px}
.cmd{padding:9px 8px;border-top:1px dashed var(--line)}
.cmd:first-child{border-top:0}
.names{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.chip{background:var(--panel2);border:1px solid var(--line);color:var(--acc);border-radius:6px;padding:1px 8px;cursor:pointer;font:inherit;font-size:13px}
.chip:active{background:rgba(57,255,136,.15)}
.arg{color:var(--acc2);font-size:12.5px}
.d{color:var(--dim);margin:3px 0 0;font-size:13px}
.d code,.nota code{color:var(--warn)}
.nota{color:var(--warn);font-size:12.5px;padding:8px 8px 2px;margin:0}
.nores{display:none;text-align:center;color:var(--dim);padding:40px 0}
footer{color:var(--dim);font-size:12px;text-align:center;padding:26px 0 0}
#t{position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));transform:translateX(-50%) translateY(20px);background:var(--acc);color:#04170c;padding:7px 14px;border-radius:8px;font-weight:700;opacity:0;pointer-events:none;transition:.2s}
#t.on{opacity:1;transform:translateX(-50%)}
[hidden]{display:none!important}
`;

// Sin comillas invertidas ni ${} para poder incrustarlo en el template de abajo
const JS = `
(function(){
var q=document.getElementById('q'),n=document.getElementById('n'),nr=document.getElementById('nores');
var cats=[].slice.call(document.querySelectorAll('details.cat'));
function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')}
function filtrar(){
  var t=norm(q.value).replace(/#/g,'').trim(),tot=0;
  cats.forEach(function(d){
    var vis=0;
    [].forEach.call(d.querySelectorAll('.cmd'),function(c){
      var ok=!t||c.getAttribute('data-s').indexOf(t)>-1;c.hidden=!ok;if(ok)vis++;
    });
    [].forEach.call(d.querySelectorAll('.nota,.intro'),function(x){x.hidden=!!t});
    d.hidden=t&&!vis;tot+=vis;
    if(t){if(d.getAttribute('data-prev')===null)d.setAttribute('data-prev',d.open?'1':'0');d.open=vis>0}
    else if(d.getAttribute('data-prev')!==null){d.open=d.getAttribute('data-prev')==='1';d.removeAttribute('data-prev')}
  });
  n.textContent=t?tot+' resultado'+(tot===1?'':'s'):'';
  nr.style.display=t&&!tot?'block':'none';
}
q.addEventListener('input',filtrar);
var toast=document.getElementById('t'),tm;
function aviso(m){toast.textContent=m;toast.className='on';clearTimeout(tm);tm=setTimeout(function(){toast.className=''},1200)}
function copiar(txt){
  function viejo(){var a=document.createElement('textarea');a.value=txt;a.style.position='fixed';a.style.opacity='0';document.body.appendChild(a);a.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(a);aviso('Copiado: '+txt)}
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(txt).then(function(){aviso('Copiado: '+txt)},viejo)}else viejo();
}
document.addEventListener('click',function(e){
  var c=e.target.closest&&e.target.closest('.chip');if(c){copiar(c.textContent);return}
  var a=e.target.closest&&e.target.closest('.chips a');
  if(a){var d=document.getElementById(a.getAttribute('href').slice(1));if(d)d.open=true}
});
if(location.hash){var d=document.getElementById(location.hash.slice(1));if(d&&d.tagName==='DETAILS')d.open=true}
})();
`;

function htmlCatalogo({ datos, urlBase, banner, fecha }) {
    const total = datos.secciones.reduce((a, s) => a + s.entradas.filter(e => e.cmds).length, 0);
    const titulo = '⚡ NEXUS•SYSTEM — Catálogo de comandos';
    const descripcion = `${total} comandos en ${datos.secciones.length} categorías. Toca para ver el catálogo completo con buscador.`;
    const imagenUrl = banner ? `${urlBase}${banner.archivo}?v=${fecha.valor}` : '';

    const og = [
        `<meta property="og:type" content="website">`,
        `<meta property="og:site_name" content="NEXUS•SYSTEM">`,
        `<meta property="og:title" content="${esc(titulo)}">`,
        `<meta property="og:description" content="${esc(descripcion)}">`,
        `<meta property="og:url" content="${esc(urlBase)}">`,
        imagenUrl && `<meta property="og:image" content="${esc(imagenUrl)}">`,
        imagenUrl && banner.dim && `<meta property="og:image:width" content="${banner.dim.w}">`,
        imagenUrl && banner.dim && `<meta property="og:image:height" content="${banner.dim.h}">`,
        `<meta name="twitter:card" content="${imagenUrl ? 'summary_large_image' : 'summary'}">`,
        `<meta name="twitter:title" content="${esc(titulo)}">`,
        `<meta name="twitter:description" content="${esc(descripcion)}">`,
        imagenUrl && `<meta name="twitter:image" content="${esc(imagenUrl)}">`
    ].filter(Boolean).join('\n');

    const chips = datos.secciones.map(s =>
        `<a href="#cat-${slug(s.titulo)}">${esc(s.titulo)}</a>`).join('');

    const cats = datos.secciones.map(s => {
        const items = s.entradas.map(e => {
            if (e.nota) return `<p class="nota">${e.nota.split('\n').map(formatoWA).join('<br>')}</p>`;
            const buscar = norm([...e.cmds, ...e.args, e.desc].join(' ').replace(/#/g, ''));
            const nombres = e.cmds.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('');
            const args = e.args.length ? `<span class="arg">${esc(e.args.join(' '))}</span>` : '';
            const desc = e.desc ? `<p class="d">${formatoWA(e.desc)}</p>` : '';
            return `<div class="cmd" data-s="${esc(buscar)}"><div class="names">${nombres}${args}</div>${desc}</div>`;
        }).join('\n');
        const cuantos = s.entradas.filter(e => e.cmds).length;
        return `<details class="cat" id="cat-${slug(s.titulo)}">
<summary><span class="ct">${esc(s.titulo)}</span><span class="cn">${cuantos}</span></summary>
${s.intro ? `<p class="intro">${formatoWA(s.intro)}</p>` : ''}
<div class="list">
${items}
</div>
</details>`;
    }).join('\n');

    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descripcion)}">
<meta name="theme-color" content="#080c11">
${og}
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header class="hero">
${banner ? `<img class="banner" src="${banner.archivo}" alt="Nexus System">` : ''}
<div class="prompt"><b>$</b> nexus --comandos</div>
<h1>⚡ NEXUS•SYSTEM<span class="cur"></span></h1>
<p class="sub">Bot de WhatsApp · ${total} comandos · ${datos.secciones.length} categorías${datos.dev ? ' · por ' + esc(datos.dev) : ''}</p>
${datos.canal ? `<a class="btn" href="${esc(datos.canal)}" rel="noopener">Unirse al canal</a>` : ''}
<a class="btn" href="#cat-${slug(datos.secciones[0].titulo)}">Ver comandos ↓</a>
</header>

<div class="bar">
<label class="search"><span>›</span><input id="q" type="search" placeholder="buscar comando…  ej: perfil, sticker" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"><small id="n"></small></label>
<nav class="chips">${chips}</nav>
</div>

<main>
${cats}
<div class="nores" id="nores">Sin resultados. Prueba con otra palabra.</div>
</main>

<footer>Toca un comando para copiarlo · Actualizado ${esc(fecha.legible)}</footer>
</div>
<div id="t"></div>
<script>${JS}</script>
</body>
</html>
`;
}

// ── Main ────────────────────────────────────────────────────────────────────
function main() {
    const urlBase = normalizarUrl(process.argv[2] || process.env.CATALOGO_URL);
    if (!urlBase) {
        console.error('❌ Falta la URL donde va a vivir la página.\n   Ejemplo: node scripts/generar_catalogo.js https://usuario.github.io/nexus-web/');
        process.exit(1);
    }
    if (!urlBase.startsWith('https://')) {
        console.error('⚠️  La URL debería ser HTTPS (WhatsApp no genera la tarjeta con http).');
    }

    let construirMenu, leerMenuMedia;
    try {
        ({ construirMenu, leerMenuMedia } = require(path.join(RAIZ, 'src', 'menu')));
    } catch (e) {
        console.error('❌ No pude cargar src/menu.js (¿corriste npm install?):', e.message);
        process.exit(1);
    }

    const texto = construirMenu('Nexus', 0, '0');
    const datos = parsearMenu(texto);
    if (!datos.secciones.length) {
        console.error('❌ No encontré comandos en el menú (cambió el formato de construirMenu?).');
        process.exit(1);
    }

    fs.mkdirSync(SALIDA, { recursive: true });

    // Imagen de la tarjeta: data/catalogo_banner.(jpg|jpeg|png) si existe; si no, la imagen del #menu
    let origen = null;
    for (const ext of ['jpg', 'jpeg', 'png']) {
        const p = path.join(RAIZ, 'data', `catalogo_banner.${ext}`);
        if (fs.existsSync(p)) { origen = p; break; }
    }
    if (!origen) {
        const media = leerMenuMedia();
        if (media && media.tipo === 'image' && fs.existsSync(media.path)) origen = media.path;
    }
    let banner = null;
    if (origen) {
        const ext = path.extname(origen).toLowerCase() === '.png' ? 'png' : 'jpg';
        const archivo = `menu-banner.${ext}`;
        const buf = fs.readFileSync(origen);
        fs.writeFileSync(path.join(SALIDA, archivo), buf);
        banner = { archivo, dim: tamanoImagen(buf) };
    } else {
        console.warn('⚠️  No encontré imagen del menú (usa #setmenuimage o pon data/catalogo_banner.jpg). La tarjeta saldrá sin imagen.');
    }

    const ahora = new Date();
    const fecha = {
        valor: ahora.toISOString().slice(0, 16).replace(/[-:T]/g, ''),
        legible: ahora.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'America/Bogota' })
    };

    fs.writeFileSync(path.join(SALIDA, 'index.html'), htmlCatalogo({ datos, urlBase, banner, fecha }));
    fs.writeFileSync(path.join(SALIDA, '.nojekyll'), '');

    const total = datos.secciones.reduce((a, s) => a + s.entradas.filter(e => e.cmds).length, 0);
    console.log(`✅ Catálogo generado en web/  (${total} comandos, ${datos.secciones.length} categorías)`);
    console.log(`   URL:    ${urlBase}`);
    console.log(`   Imagen: ${banner ? banner.archivo + (banner.dim ? ` (${banner.dim.w}x${banner.dim.h})` : '') : 'sin imagen'}`);
    // menu.js carga módulos del bot que pueden dejar timers activos
    process.exit(0);
}

if (require.main === module) main();
module.exports = { parsearMenu, htmlCatalogo, ES_NSFW };
