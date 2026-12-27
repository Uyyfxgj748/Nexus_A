#!/data/data/com.termux/files/usr/bin/bash
# ─────────────────────────────────────────────
#  Nexus Bot — instalación en Termux
#  Uso (desde la carpeta del proyecto):  bash termux/setup.sh
#  Se puede correr varias veces sin problema.
# ─────────────────────────────────────────────
set -u
cd "$(dirname "$0")/.." || exit 1

case "${PREFIX:-}" in
  *com.termux*) ;;
  *) echo "⚠️  Esto está pensado para Termux (Android). Continúo igual." ;;
esac

echo ""
echo "📦 [1/5] Actualizando paquetes..."
pkg update -y && pkg upgrade -y

echo ""
echo "📦 [2/5] Instalando dependencias del sistema..."
pkg install -y nodejs-lts git ffmpeg python unzip \
  || { echo "❌ Falló 'pkg install'. Revisa tu conexión o corre 'termux-change-repo' y reintenta."; exit 1; }
command -v yt-dlp >/dev/null 2>&1 || pkg install -y yt-dlp || pip install -U yt-dlp || echo "⚠️  No se pudo instalar yt-dlp (las descargas no van a funcionar)."

echo ""
echo "🔧 [3/5] Preparando npm..."
# El package-lock original apunta al proxy interno de Replit (no existe fuera de Replit)
if grep -q "package-firewall.replit.local" package-lock.json 2>/dev/null; then
  sed -i 's|http://package-firewall.replit.local/npm/|https://registry.npmjs.org/|g' package-lock.json
  echo "  ✔ package-lock.json corregido (URLs de Replit → registry.npmjs.org)"
fi
# Dependencias que vienen de GitHub: sin llaves SSH, usar https
git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" 2>/dev/null
git config --global --add url."https://github.com/".insteadOf "git@github.com:" 2>/dev/null

echo ""
echo "📦 [4/5] Instalando dependencias de npm (puede tardar varios minutos)..."
SHARP_IGNORE_GLOBAL_LIBVIPS=1 npm install --no-audit --no-fund
NPM_EXIT=$?
bash termux/fix-sharp.sh   # en Android sharp se instala en modo WebAssembly
npm install -g pm2 --no-audit --no-fund || echo "⚠️  pm2 no se pudo instalar; start.sh usará un bucle simple de reinicio."

echo ""
echo "📝 [5/5] Configurando .env..."
if [ ! -f .env ]; then
  cp .env.example .env
  read -r -p "Tu número con código de país, sin + ni espacios (Enter para saltar): " NUM
  NUM="$(echo "$NUM" | tr -dc '0-9')"
  if [ -n "$NUM" ]; then
    sed -i "s|^PHONE_NUMBER=.*|PHONE_NUMBER=$NUM|" .env
    sed -i "s|^SUPER_OWNER_JID=.*|SUPER_OWNER_JID=${NUM}@s.whatsapp.net|" .env
  fi
else
  echo "  ✔ .env ya existe, no lo toco."
fi
mkdir -p logs

echo ""
echo "🔎 Verificando que todo cargue..."
FALLOS=0
check() { # check "nombre" comando...
  local nombre="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "  ✅ $nombre"; else echo "  ❌ $nombre"; FALLOS=1; fi
}
check "sharp"           node -e "require('sharp')"
check "@napi-rs/canvas" node -e "require('@napi-rs/canvas')"
check "baileys"         node -e "require('@whiskeysockets/baileys')"
check "ffmpeg"          ffmpeg -version
check "yt-dlp"          yt-dlp --version
echo "  ℹ️  node $(node -v) · npm $(npm -v)"

echo ""
if [ "$FALLOS" -eq 0 ] && [ "$NPM_EXIT" -eq 0 ]; then
  echo "✅ Listo. Siguiente paso:  bash termux/start.sh"
else
  echo "⚠️  Algo no cargó (o npm install terminó con error). Copia el error de arriba y se resuelve."
fi
