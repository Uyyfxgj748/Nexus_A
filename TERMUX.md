# Nexus Bot en Termux

## Instalación

1. Clona el repo en Termux (o copia la carpeta) y aplica este parche encima:
   ```
   pkg install -y git unzip
   git clone https://github.com/Uyyfxgj748/Nexus_A.git
   unzip -o /ruta/al/parche.zip -d Nexus_A
   ```
   (Si el zip está en Descargas, corre antes `termux-setup-storage` y usa `~/storage/downloads/`.)
2. Instala todo: `cd Nexus_A && bash termux/setup.sh`
3. Primer arranque (vincular WhatsApp con código): `bash termux/start.sh`
   Cuando conecte, `Ctrl+C` y vuelve a correr `bash termux/start.sh` → queda en segundo plano con pm2.

## Ojo con esto

- **Apaga el bot en Replit antes de arrancar en Termux.** Dos instancias con la misma sesión se desconectan entre sí.
- **Sesión:** si quieres conservar la vinculación actual, copia la carpeta `auth_info/` al proyecto en Termux. Si no, se vincula de nuevo.
- **Preview grande del `#menu`:** necesita un dominio HTTPS público. En Termux no hay uno, así que el menú sale sin esa tarjeta. Si montas un túnel (cloudflared / ngrok), pon su dominio en `.env` como `PUBLIC_DOMAIN=algo.trycloudflare.com`.
- **Que Android no lo mate:** en Ajustes → Batería, quita la optimización de batería a Termux. `start.sh` ya usa `termux-wake-lock`.
- **Stickers de texto:** usan las fuentes de Android (Roboto). Si quieres DejaVu, deja `DejaVuSans.ttf` y `DejaVuSans-Bold.ttf` en la carpeta `fonts/`.
- **yt-dlp:** en Termux se usa el instalado por `pkg`/`pip` y el auto-update del bot se salta. Actualiza con `pkg upgrade yt-dlp` o `pip install -U yt-dlp`.
- **Cookies:** la carpeta `cookies/` trae sesiones activas. Mantén el repo en privado.

## Qué cambió respecto al original

- `src/plataforma.js` (nuevo): resuelve ffmpeg, yt-dlp, fuentes y dominio público según la plataforma. Overrides opcionales en `.env`: `FFMPEG_PATH`, `YTDLP_PATH`, `PUBLIC_DOMAIN`.
- `package-lock.json`: traía las URLs del proxy interno de Replit y `npm install` fallaba fuera de Replit; ahora apuntan a registry.npmjs.org (mismas versiones).
- `sharp` sube de 0.32 a 0.34: la 0.32 no compila con Node 24 y la 0.34 corre en Android como WebAssembly (`termux/fix-sharp.sh`). Si después de un `npm install` sharp deja de cargar, corre `bash termux/fix-sharp.sh`.
- `@ffmpeg-installer/ffmpeg` pasa a `optionalDependencies` y deja de ser obligatorio (no existe binario para Android; antes tumbaba el arranque).
- Se quita `yt-dlp-exec` de las dependencias (el código no lo usa y su postinstall descarga un binario que no corre en Android).
- Replit, VPS y Termux siguen funcionando con el mismo código.

## Catálogo web de comandos + tarjeta con imagen en el #menu

La tarjeta con imagen que sale arriba del `#menu` abre una página con todos los comandos (buscador, categorías, toca un comando para copiarlo). La página se genera sola desde el propio menú y se publica gratis en GitHub Pages.

1. Crea un repo **público y vacío** en github.com (por ejemplo `nexus-web`) y un token con permiso `repo`.
2. `bash termux/publicar-catalogo.sh` (genera `web/`, la sube y guarda `CATALOGO_URL` en `.env`).
3. En el repo: Settings → Pages → Branch `main` / root → Save. Espera 1-2 min.
4. Cuando la URL abra bien: `pm2 restart nexus-bot` y prueba `#menu`.

Notas:
- Cada vez que cambies comandos, vuelve a correr el script del paso 2.
- Los comandos +18 no se publican en la página.
- La tarjeta usa la imagen de tu `#menu`. Para una imagen horizontal (1200x630) solo para la tarjeta, ponla en `data/catalogo_banner.jpg` y vuelve a publicar.
- Si WhatsApp muestra una tarjeta vieja, es caché: espera un rato o publica de nuevo (la imagen cambia de versión sola).
- `data/menu_media.json` guardaba la ruta de Replit; `menu.js` ahora busca la imagen dentro de `data/` si esa ruta no existe.
